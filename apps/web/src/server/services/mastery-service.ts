/**
 * Mastery state: read, project, persist.
 *
 * `mastery_states` is a CACHE of the evidence ledger, not a source of truth. It
 * exists because replaying every response on each request would be absurd, but
 * it can always be rebuilt from `responses` — which is exactly why the ledger
 * must be immutable and this table need not be.
 */

import { bktUpdate, deriveGrade, masteryStandardError } from '@diveredu/domain/mastery';
import {
  elapsedDaysBetween,
  nextInterval,
  retrievability,
  reviewMemory,
  adjustIntervalForTarget,
  targetRetention,
  type MemoryState,
} from '@diveredu/domain/memory';
import type { IntegrityTier, IrtParameters, MasteryState, UUID } from '@diveredu/domain';
import { emptyMasteryState } from '@diveredu/domain';
import type { Db } from '@diveredu/db';
import type { ProgramContext } from './curriculum-service.js';

export async function loadMasteryStates(
  db: Db,
  userId: UUID,
  conceptIds: readonly UUID[],
): Promise<Map<UUID, MasteryState>> {
  const states = new Map<UUID, MasteryState>();
  if (conceptIds.length === 0) return states;

  const rows = await db
    .selectFrom('mastery_states')
    .selectAll()
    .where('user_id', '=', userId)
    .where('concept_id', 'in', [...conceptIds])
    .execute();

  for (const row of rows) {
    states.set(row.concept_id, {
      conceptId: row.concept_id,
      mastery: row.mastery,
      masterySe: row.mastery_se,
      stability: row.stability,
      difficulty: row.difficulty,
      reps: row.reps,
      lapses: row.lapses,
      lastReviewAt: row.last_review_at,
      dueAt: row.due_at,
      evidenceCount: row.evidence_count,
      verifiedCount: row.verified_count,
    });
  }
  return states;
}

export interface MasteryUpdateInput {
  readonly userId: UUID;
  readonly conceptId: UUID;
  readonly current: MasteryState | undefined;
  readonly isCorrect: boolean;
  readonly itemParams: IrtParameters;
  readonly hintsUsed: number;
  readonly timeMs: number;
  readonly expectedTimeMs: number;
  readonly confidence: number | null;
  readonly tier: IntegrityTier;
  readonly integrityWeight: number;
  readonly now: Date;
  readonly program: ProgramContext;
  readonly daysToTarget: number | null;
}

export interface MasteryUpdateResult {
  readonly before: MasteryState;
  readonly after: MasteryState;
  readonly masteryDelta: number;
}

/**
 * Advance a single (user, concept) state by one observation.
 *
 * Two models run side by side and answer different questions:
 *   BKT  — "does this learner know it?"      (mastery)
 *   FSRS — "can they still retrieve it?"     (stability, due date)
 *
 * Keeping them separate is the point. A learner can have high mastery and low
 * retrievability, and collapsing the two into one number is what makes every
 * other credential in the world silent about the passage of time.
 */
export function computeMasteryUpdate(input: MasteryUpdateInput): MasteryUpdateResult {
  const before = input.current ?? emptyMasteryState(input.conceptId);
  const timeRatio = input.expectedTimeMs > 0 ? input.timeMs / input.expectedTimeMs : 1;

  const bkt = bktUpdate(before.mastery, {
    isCorrect: input.isCorrect,
    itemParams: input.itemParams,
    hintsUsed: input.hintsUsed,
    timeRatio,
    tier: input.tier,
    integrityWeight: input.integrityWeight,
  });

  const grade = deriveGrade({
    isCorrect: input.isCorrect,
    hintsUsed: input.hintsUsed,
    timeRatio,
    confidence: input.confidence,
  });

  const memoryBefore: MemoryState | null =
    before.reps === 0
      ? null
      : {
          stability: before.stability,
          difficulty: before.difficulty,
          reps: before.reps,
          lapses: before.lapses,
        };

  const elapsedDays = before.lastReviewAt
    ? elapsedDaysBetween(before.lastReviewAt, input.now)
    : 0;

  const memory = reviewMemory(memoryBefore, grade, elapsedDays);

  const evidenceCount = before.evidenceCount + 1;
  const verifiedCount = before.verifiedCount + (input.tier === 'practice' ? 0 : 1);

  // Schedule the next review against the retention target for this concept
  // under this program's objective, then pull it back if it would land after
  // the learner's target date.
  const pc = input.program.programConcepts.get(input.conceptId);
  const target = targetRetention({
    objective: input.program.objective,
    daysToTarget: input.daysToTarget,
    conceptExpectedPoints: pc?.expectedPoints ?? 0,
    totalPoints: input.program.totalPoints,
    dependentConceptCount: input.program.graph.dependentCount(input.conceptId),
  });

  const rawInterval = nextInterval(memory.stability, target);
  const intervalDays = adjustIntervalForTarget(
    rawInterval,
    input.daysToTarget,
    input.program.objective,
  );

  const after: MasteryState = {
    conceptId: input.conceptId,
    mastery: bkt.mastery,
    masterySe: masteryStandardError(bkt.mastery, evidenceCount, verifiedCount),
    stability: memory.stability,
    difficulty: memory.difficulty,
    reps: memory.reps,
    lapses: memory.lapses,
    lastReviewAt: input.now,
    dueAt: new Date(input.now.getTime() + intervalDays * 86_400_000),
    evidenceCount,
    verifiedCount,
  };

  return { before, after, masteryDelta: after.mastery - before.mastery };
}

export async function persistMasteryState(
  db: Db,
  userId: UUID,
  state: MasteryState,
): Promise<void> {
  await db
    .insertInto('mastery_states')
    .values({
      user_id: userId,
      concept_id: state.conceptId,
      mastery: state.mastery,
      mastery_se: state.masterySe,
      stability: state.stability,
      difficulty: state.difficulty,
      reps: state.reps,
      lapses: state.lapses,
      last_review_at: state.lastReviewAt ?? undefined,
      due_at: state.dueAt ?? undefined,
      evidence_count: state.evidenceCount,
      verified_count: state.verifiedCount,
      updated_at: new Date(),
    })
    .onConflict((oc) =>
      oc.columns(['user_id', 'concept_id']).doUpdateSet({
        mastery: state.mastery,
        mastery_se: state.masterySe,
        stability: state.stability,
        difficulty: state.difficulty,
        reps: state.reps,
        lapses: state.lapses,
        last_review_at: state.lastReviewAt ?? undefined,
        due_at: state.dueAt ?? undefined,
        evidence_count: state.evidenceCount,
        verified_count: state.verifiedCount,
        updated_at: new Date(),
      }),
    )
    .execute();
}

/** Current retrievability of a stored state, computed at read time. */
export function currentRetrievability(state: MasteryState, now: Date): number {
  if (state.lastReviewAt === null || state.stability <= 0) return 0;
  return retrievability(elapsedDaysBetween(state.lastReviewAt, now), state.stability);
}
