/**
 * Session and response handling — the hot path.
 *
 * This is where the engine actually runs. Every architectural rule that matters
 * is enforced here or nowhere:
 *
 *   · Items leave through `toSafeItem`, never as raw rows.
 *   · Responses are appended, never updated.
 *   · Item calibration moves on every single response, so a freshly contributed
 *     item starts becoming useful immediately rather than after a nightly job.
 *   · The mastery snapshot BEFORE the response is written to the ledger,
 *     because causal effect cannot be reconstructed after the state has moved.
 */

import { randomUUID } from 'node:crypto';
import { toSafeItem, type SafeItem } from '@diveredu/contracts';
import { Rng, seededRng } from '@diveredu/domain/math';
import {
  buildSessionQueue,
  type CandidateItem,
  type SelectionContext,
} from '@diveredu/domain/scheduling';
import { eloUpdate, effectiveParameters } from '@diveredu/domain/psychometrics';
import { assessIntegrity, countPatternInversions } from '@diveredu/domain/integrity';
import {
  DEFAULT_IRT_PRIOR,
  type IntegrityTier,
  type IrtParameters,
  type UUID,
} from '@diveredu/domain';
import { sql, type Db } from '@diveredu/db';
import { loadProgramContext, type ProgramContext } from './curriculum-service.js';
import { computeMasteryUpdate, loadMasteryStates, persistMasteryState } from './mastery-service.js';

const DEFAULT_SESSION_LENGTH = 20;
const MAX_SESSION_LENGTH = 120;
const DEFAULT_EXPECTED_TIME_MS = 45_000;

export class SessionError extends Error {
  constructor(
    readonly code:
      'session_closed' | 'item_not_in_session' | 'already_answered' | 'not_found' | 'forbidden',
    message: string,
  ) {
    super(message);
    this.name = 'SessionError';
  }
}

export interface StartSessionInput {
  readonly userId: UUID;
  readonly goalId: UUID;
  readonly kind: 'practice' | 'review' | 'mock_exam' | 'assessment';
  readonly tier: IntegrityTier;
  readonly length?: number;
  readonly deviceFingerprint?: string;
  readonly now?: Date;
}

export interface StartSessionResult {
  readonly sessionId: UUID;
  readonly items: readonly SafeItem[];
  readonly startedAt: Date;
  readonly program: ProgramContext;
}

export async function startSession(db: Db, input: StartSessionInput): Promise<StartSessionResult> {
  const now = input.now ?? new Date();

  const goal = await db
    .selectFrom('learning_goals')
    .select(['id', 'user_id', 'program_id', 'target_date', 'daily_minutes'])
    .where('id', '=', input.goalId)
    .executeTakeFirst();

  if (!goal) throw new SessionError('not_found', `goal ${input.goalId} not found`);
  if (goal.user_id !== input.userId) {
    throw new SessionError('forbidden', 'goal belongs to a different learner');
  }

  const program = await loadProgramContext(db, goal.program_id);
  const conceptIds = [...program.scope];
  if (conceptIds.length === 0) {
    throw new SessionError('not_found', 'program has no mapped concepts');
  }

  const mastery = await loadMasteryStates(db, input.userId, conceptIds);
  const theta = await loadTheta(db, input.userId, program);

  const candidates = await loadCandidateItems(db, conceptIds);
  if (candidates.length === 0) {
    throw new SessionError('not_found', 'no published items available for this program');
  }

  const sessionId = randomUUID();
  const length = Math.min(input.length ?? DEFAULT_SESSION_LENGTH, MAX_SESSION_LENGTH);
  const daysToTarget = goal.target_date
    ? Math.ceil((new Date(String(goal.target_date)).getTime() - now.getTime()) / 86_400_000)
    : null;

  const selectionContext: SelectionContext = {
    theta,
    mastery,
    graph: program.graph,
    programConcepts: program.programConcepts,
    retention: {
      objective: program.objective,
      daysToTarget,
      safetyCritical: false,
    },
    totalPoints: program.totalPoints,
    lastConceptId: null,
    excludeItemIds: new Set(),
    now,
    // Seeded by session id, so the queue is reproducible for support and audit.
    rng: seededRng(sessionId),
  };

  const queue = buildSessionQueue(candidates, selectionContext, length);
  if (queue.length === 0) {
    throw new SessionError(
      'not_found',
      'no eligible items: prerequisites for this program are not yet met',
    );
  }

  const itemIds = queue.map((q) => q.item.id);
  const fullItems = await loadFullItems(db, itemIds);

  await db.transaction().execute(async (trx) => {
    await trx
      .insertInto('sessions')
      .values({
        id: sessionId,
        user_id: input.userId,
        goal_id: input.goalId,
        kind: input.kind,
        tier: input.tier,
        device_fp: input.deviceFingerprint ?? null,
        started_at: now,
      })
      .execute();

    // Record the planned queue so /next can serve it without re-running
    // selection, and so an auditor can see exactly what was offered.
    await trx
      .insertInto('session_queue')
      .values(
        queue.map((q, position) => ({
          session_id: sessionId,
          position,
          item_id: q.item.id,
          concept_id: q.item.conceptId,
          selection_score: q.score,
          selection_breakdown: JSON.stringify(q.breakdown),
        })),
      )
      .execute();
  });

  // ⚠️ The ONLY path by which an item reaches a client.
  const safeItems = itemIds
    .map((id) => fullItems.get(id))
    .filter((item): item is NonNullable<typeof item> => item !== undefined)
    .map(toSafeItem);

  return { sessionId, items: safeItems, startedAt: now, program };
}

export interface SubmitResponseInput {
  readonly userId: UUID;
  readonly sessionId: UUID;
  readonly itemId: UUID;
  readonly chosenOption: string | null;
  readonly timeMs: number;
  readonly confidence: number | null;
  readonly hintsUsed: number;
  readonly focusLossEvents: number;
  readonly now?: Date;
}

export interface SubmitResponseResult {
  readonly isCorrect: boolean;
  readonly correctOption: string;
  readonly rationale: string | null;
  readonly distractorNote: string | null;
  readonly masteryBefore: number;
  readonly masteryAfter: number;
  readonly xpEarned: number;
  readonly nextDueAt: Date | null;
  readonly unlockedConceptIds: readonly UUID[];
  /**
   * False when the item was unvalidated, so this response moved the item's
   * calibration but not the learner's mastery. Surfaced rather than hidden: a
   * learner who answers correctly and sees no progress deserves to know why,
   * and "this question is still being tested" is a better answer than silence.
   */
  readonly countedAsEvidence: boolean;
  readonly evidenceNote: string | null;
}

/**
 * Record one response.
 *
 * Everything happens in a single transaction: the ledger append, the mastery
 * projection, and the item calibration. A partial write here would mean an
 * observation counted toward a credential but not toward calibration, or the
 * reverse — a silent, permanent inconsistency in the asset we sell.
 */
export async function submitResponse(
  db: Db,
  input: SubmitResponseInput,
): Promise<SubmitResponseResult> {
  const now = input.now ?? new Date();

  const session = await db
    .selectFrom('sessions')
    .select(['id', 'user_id', 'goal_id', 'tier', 'ended_at'])
    .where('id', '=', input.sessionId)
    .executeTakeFirst();

  if (!session) throw new SessionError('not_found', 'session not found');
  if (session.user_id !== input.userId) {
    throw new SessionError('forbidden', 'session belongs to a different learner');
  }
  if (session.ended_at !== null) {
    throw new SessionError('session_closed', 'session has already been closed');
  }

  const queued = await db
    .selectFrom('session_queue')
    .select(['item_id', 'position'])
    .where('session_id', '=', input.sessionId)
    .where('item_id', '=', input.itemId)
    .executeTakeFirst();

  if (!queued) {
    throw new SessionError(
      'item_not_in_session',
      'item was not offered in this session; responses to unrequested items are not evidence',
    );
  }

  const existing = await db
    .selectFrom('responses')
    .select('id')
    .where('session_id', '=', input.sessionId)
    .where('item_id', '=', input.itemId)
    .executeTakeFirst();

  if (existing) {
    throw new SessionError('already_answered', 'this item has already been answered');
  }

  const item = await db
    .selectFrom('items')
    .select([
      'id',
      'concept_id',
      'correct_option',
      'rationale',
      'distractor_notes',
      'irt_a',
      'irt_b',
      'irt_c',
      'irt_calibrated_n',
      'elo_b',
      'mean_time_ms',
      'exposure_count',
      'provenance',
      'quarantine',
      'probation_responses',
    ])
    .where('id', '=', input.itemId)
    .executeTakeFirst();

  if (!item) throw new SessionError('not_found', 'item not found');

  const goal = session.goal_id
    ? await db
        .selectFrom('learning_goals')
        .select(['program_id', 'target_date'])
        .where('id', '=', session.goal_id)
        .executeTakeFirst()
    : undefined;

  if (!goal) throw new SessionError('not_found', 'session has no associated goal');

  const program = await loadProgramContext(db, goal.program_id);
  const isCorrect = input.chosenOption === item.correct_option;

  const params: IrtParameters =
    item.irt_a !== null && item.irt_b !== null && item.irt_c !== null
      ? { a: item.irt_a, b: item.irt_b, c: item.irt_c, calibratedN: item.irt_calibrated_n }
      : { ...DEFAULT_IRT_PRIOR, b: item.elo_b, calibratedN: item.irt_calibrated_n };

  const masteryStates = await loadMasteryStates(db, input.userId, [item.concept_id]);
  const currentState = masteryStates.get(item.concept_id);
  const theta = await loadTheta(db, input.userId, program);

  const daysToTarget = goal.target_date
    ? Math.ceil((new Date(String(goal.target_date)).getTime() - now.getTime()) / 86_400_000)
    : null;

  const expectedTimeMs = item.mean_time_ms ?? DEFAULT_EXPECTED_TIME_MS;

  // ⚠️ THE QUARANTINE GATE.
  //
  // An unvalidated item is SERVED but carries zero evidential weight. This is
  // the line that makes on-demand generation safe: we cannot validate an item
  // without serving it, and we cannot afford for an unvalidated item to move a
  // mastery estimate that a credential is derived from. So the learner sees it,
  // answers it, and the response is recorded for the ITEM's own calibration —
  // while their mastery is untouched until the item has earned the right to
  // move it.
  //
  // The cost is a slightly less efficient session. The alternative is a
  // credential resting partly on unvalidated machine output.
  const countsAsEvidence = item.quarantine === 'validated';

  // Integrity is assessed at session close; during the session we apply full
  // weight and reconcile afterwards. Reconciliation is possible precisely
  // because the ledger keeps the raw observation.
  const update = computeMasteryUpdate({
    userId: input.userId,
    conceptId: item.concept_id,
    current: currentState,
    isCorrect,
    itemParams: params,
    hintsUsed: input.hintsUsed,
    timeMs: input.timeMs,
    expectedTimeMs,
    confidence: input.confidence,
    tier: session.tier,
    integrityWeight: countsAsEvidence ? 1 : 0,
    now,
    program,
    daysToTarget,
  });

  const responseCount = await countUserResponses(db, input.userId);
  const elo = eloUpdate({
    theta,
    itemDifficulty: item.elo_b,
    isCorrect,
    userResponseCount: responseCount,
    itemResponseCount: Number(item.exposure_count),
  });

  const xpEarned = computeXp(isCorrect, input.hintsUsed, session.tier);

  await db.transaction().execute(async (trx) => {
    // 1. Append to the ledger. Note prior_mastery and theta_before: the causal
    //    analysis is impossible without the state as it was before the answer.
    await trx
      .insertInto('responses')
      .values({
        session_id: input.sessionId,
        user_id: input.userId,
        item_id: input.itemId,
        concept_id: item.concept_id,
        chosen_option: input.chosenOption,
        is_correct: isCorrect,
        time_ms: input.timeMs,
        confidence: input.confidence,
        hints_used: input.hintsUsed,
        explanation_id: null,
        assignment_arm: 'none',
        tier: session.tier,
        prior_mastery: update.before.mastery,
        theta_before: theta,
        created_at: now,
      })
      .execute();

    // 2. Project mastery.
    await persistMasteryState(trx as unknown as Db, input.userId, update.after);

    // 3. Move item calibration immediately.
    //
    // This runs for quarantined items TOO, and that is the whole mechanism: a
    // quarantined item accumulates its own statistics from real responses, and
    // those statistics are what eventually let it out. Withholding calibration
    // from unvalidated items would leave them permanently unvalidatable.
    await trx
      .updateTable('items')
      .set({
        elo_b: elo.itemDifficulty,
        exposure_count: sql`exposure_count + 1`,
        // First response promotes quarantined → probationary. The states differ
        // in what an operator should do about them: 'quarantined' means untested,
        // 'probationary' means under test.
        quarantine: item.quarantine === 'quarantined' ? 'probationary' : item.quarantine,
        probation_responses: countsAsEvidence
          ? item.probation_responses
          : sql`probation_responses + 1`,
        updated_at: now,
      })
      .where('id', '=', input.itemId)
      .execute();

    // 4. Move learner ability — only on evidence that counts. Theta is a
    //    property of the LEARNER, so an unvalidated item must not move it for
    //    the same reason it must not move mastery.
    if (countsAsEvidence) {
      await trx
        .insertInto('ability_estimates')
        .values({
          user_id: input.userId,
          domain: domainOf(program, item.concept_id),
          theta: elo.theta,
          theta_se: 1,
          response_count: 1,
          updated_at: now,
        })
        .onConflict((oc) =>
          oc.columns(['user_id', 'domain']).doUpdateSet({
            theta: elo.theta,
            response_count: sql`ability_estimates.response_count + 1`,
            updated_at: now,
          }),
        )
        .execute();
    }

    await trx
      .updateTable('users')
      .set({ xp_total: sql`xp_total + ${xpEarned}`, updated_at: now })
      .where('id', '=', input.userId)
      .execute();
  });

  const unlocked = findUnlockedConcepts(program, item.concept_id, masteryStates, update.after);
  const distractorNotes = item.distractor_notes as Record<string, string> | null;

  return {
    isCorrect,
    correctOption: item.correct_option,
    rationale: item.rationale,
    distractorNote:
      !isCorrect && input.chosenOption && distractorNotes
        ? (distractorNotes[input.chosenOption] ?? null)
        : null,
    masteryBefore: update.before.mastery,
    masteryAfter: update.after.mastery,
    xpEarned,
    nextDueAt: update.after.dueAt,
    unlockedConceptIds: unlocked,
    countedAsEvidence: countsAsEvidence,
    evidenceNote: countsAsEvidence
      ? null
      : 'This question is still being tested, so your answer did not change your mastery ' +
        'estimate. It did help calibrate the question itself — which is how it earns its way ' +
        'into the scored pool.',
  };
}

export interface CloseSessionResult {
  readonly itemsAnswered: number;
  readonly correctCount: number;
  readonly accuracy: number;
  readonly durationMs: number;
  readonly xpEarned: number;
  readonly integrityScore: number;
  readonly masteryDeltas: readonly { conceptId: UUID; before: number; after: number }[];
}

export async function closeSession(
  db: Db,
  userId: UUID,
  sessionId: UUID,
  now = new Date(),
): Promise<CloseSessionResult> {
  const session = await db
    .selectFrom('sessions')
    .select(['id', 'user_id', 'started_at', 'ended_at', 'device_fp'])
    .where('id', '=', sessionId)
    .executeTakeFirst();

  if (!session) throw new SessionError('not_found', 'session not found');
  if (session.user_id !== userId) throw new SessionError('forbidden', 'not your session');
  if (session.ended_at !== null) {
    throw new SessionError('session_closed', 'session already closed');
  }

  const responses = await db
    .selectFrom('responses')
    .innerJoin('items', 'items.id', 'responses.item_id')
    .select([
      'responses.concept_id',
      'responses.is_correct',
      'responses.time_ms',
      'responses.prior_mastery',
      'items.mean_time_ms',
      'items.elo_b',
    ])
    .where('responses.session_id', '=', sessionId)
    .execute();

  const itemsAnswered = responses.length;
  const correctCount = responses.filter((r) => r.is_correct).length;

  let implausiblyFast = 0;
  for (const r of responses) {
    const expected = r.mean_time_ms ?? DEFAULT_EXPECTED_TIME_MS;
    if (r.time_ms / expected < 0.3) implausiblyFast++;
  }

  const inversions = countPatternInversions(
    responses.map((r) => ({
      conceptId: r.concept_id,
      difficulty: r.elo_b,
      isCorrect: r.is_correct,
    })),
  );

  const integrity = assessIntegrity({
    itemCount: itemsAnswered,
    implausiblyFastCount: implausiblyFast,
    patternInversionCount: inversions,
    focusLossEvents: 0,
    deviceChangedMidSession: false,
    // Peer collusion analysis runs as a batch job across concurrent sessions;
    // it needs the full cohort, which is not available at close time.
    peerSimilarity: 0,
    tierDivergence: null,
  });

  await db
    .updateTable('sessions')
    .set({
      ended_at: now,
      integrity_score: integrity.score,
      integrity_flags: JSON.stringify(integrity.flags),
      integrity_band: integrity.band,
    })
    .where('id', '=', sessionId)
    .execute();

  const finalStates = await loadMasteryStates(db, userId, [
    ...new Set(responses.map((r) => r.concept_id)),
  ]);

  const deltas: { conceptId: UUID; before: number; after: number }[] = [];
  const firstPrior = new Map<UUID, number>();
  for (const r of responses) {
    if (!firstPrior.has(r.concept_id)) {
      firstPrior.set(r.concept_id, r.prior_mastery ?? 0);
    }
  }
  for (const [conceptId, before] of firstPrior) {
    deltas.push({
      conceptId,
      before,
      after: finalStates.get(conceptId)?.mastery ?? before,
    });
  }

  return {
    itemsAnswered,
    correctCount,
    accuracy: itemsAnswered > 0 ? correctCount / itemsAnswered : 0,
    durationMs: now.getTime() - session.started_at.getTime(),
    xpEarned: 0,
    integrityScore: integrity.score,
    masteryDeltas: deltas,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

async function loadCandidateItems(db: Db, conceptIds: readonly UUID[]): Promise<CandidateItem[]> {
  const rows = await db
    .selectFrom('items')
    .select([
      'id',
      'concept_id',
      'irt_a',
      'irt_b',
      'irt_c',
      'irt_calibrated_n',
      'elo_b',
      'exposure_count',
      'mean_time_ms',
    ])
    .where('concept_id', 'in', [...conceptIds])
    .where('status', '=', 'published')
    .execute();

  return rows.map((row) => ({
    id: row.id,
    conceptId: row.concept_id,
    params:
      row.irt_a !== null && row.irt_b !== null && row.irt_c !== null
        ? { a: row.irt_a, b: row.irt_b, c: row.irt_c, calibratedN: row.irt_calibrated_n }
        : { ...DEFAULT_IRT_PRIOR, b: row.elo_b, calibratedN: row.irt_calibrated_n },
    exposureCount: Number(row.exposure_count),
    meanTimeMs: row.mean_time_ms,
  }));
}

async function loadFullItems(db: Db, itemIds: readonly UUID[]) {
  const rows = await db
    .selectFrom('items')
    .select([
      'id',
      'concept_id',
      'stem',
      'stem_media_url',
      'options',
      'correct_option',
      'rationale',
      'distractor_notes',
      'hint_ladder',
      'mean_time_ms',
    ])
    .where('id', 'in', [...itemIds])
    .execute();

  const map = new Map<UUID, Parameters<typeof toSafeItem>[0]>();
  for (const row of rows) {
    map.set(row.id, {
      id: row.id,
      conceptId: row.concept_id,
      stem: row.stem,
      stemMediaUrl: row.stem_media_url,
      options: (row.options as { key: string; text: string; media?: string | null }[]).map((o) => ({
        key: o.key,
        text: o.text,
        mediaUrl: o.media ?? null,
      })),
      expectedTimeMs: row.mean_time_ms ?? DEFAULT_EXPECTED_TIME_MS,
      hintLadder: row.hint_ladder as string[],
      correctOption: row.correct_option,
      rationale: row.rationale,
      distractorNotes: row.distractor_notes as Record<string, string> | null,
    });
  }
  return map;
}

async function loadTheta(db: Db, userId: UUID, program: ProgramContext): Promise<number> {
  const rows = await db
    .selectFrom('ability_estimates')
    .select(['theta', 'response_count'])
    .where('user_id', '=', userId)
    .execute();

  if (rows.length === 0) return 0;

  // Weight by evidence volume across domains. A single pooled theta is a
  // simplification; per-domain selection uses the domain estimate directly.
  let weighted = 0;
  let total = 0;
  for (const row of rows) {
    weighted += row.theta * row.response_count;
    total += row.response_count;
  }
  void program;
  return total > 0 ? weighted / total : 0;
}

async function countUserResponses(db: Db, userId: UUID): Promise<number> {
  const row = await db
    .selectFrom('ability_estimates')
    .select(sql<number>`COALESCE(SUM(response_count), 0)`.as('total'))
    .where('user_id', '=', userId)
    .executeTakeFirst();
  return Number(row?.total ?? 0);
}

function domainOf(program: ProgramContext, conceptId: UUID): string {
  return program.graph.node(conceptId)?.domain ?? 'general';
}

function computeXp(isCorrect: boolean, hintsUsed: number, tier: IntegrityTier): number {
  const base = isCorrect ? 10 : 3; // attempting is worth something; getting it right, more
  const hintPenalty = Math.min(hintsUsed * 2, 6);
  const tierBonus = tier === 'practice' ? 0 : 5;
  return Math.max(1, base - hintPenalty + tierBonus);
}

/**
 * Concepts this response has just unlocked.
 *
 * Surfacing this is one of the few genuinely motivating moments the product can
 * offer that is not a manufactured streak: the learner has demonstrably opened
 * a door, and we can say exactly which one.
 */
function findUnlockedConcepts(
  program: ProgramContext,
  conceptId: UUID,
  before: ReadonlyMap<UUID, { mastery: number }>,
  after: { mastery: number },
): readonly UUID[] {
  const THRESHOLD = 0.65;
  const priorMastery = before.get(conceptId)?.mastery ?? 0;
  if (priorMastery >= THRESHOLD || after.mastery < THRESHOLD) return [];

  return program.graph
    .dependents(conceptId)
    .filter((edge) => edge.type === 'prerequisite')
    .map((edge) => edge.to);
}
