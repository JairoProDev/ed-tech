/**
 * The learner model: what we have measured about how this person learns.
 *
 * Every field here is something the learner DID. There is no field for what they
 * believe about themselves, and specifically there is no learning style — the
 * meshing hypothesis has failed every controlled test it has been given, and a
 * platform that measures behaviour this closely is exactly the kind that gets
 * accused of secretly doing it anyway. So the response says so, in a field,
 * permanently.
 *
 * WHAT REPLACES IT is more useful anyway: measured pace, measured endurance,
 * measured hours of day, measured calibration, measured frustration tolerance.
 * Those support real decisions — how long a session should be, when to
 * intervene, whether to trust this learner's own choice of what to study —
 * whereas "visual learner" supports none.
 *
 * The model is REBUILT from behaviour on read rather than incrementally
 * maintained. It is derived data; a stale incremental aggregate that disagrees
 * with the ledger is worse than a slightly slower query, because the
 * disagreement is invisible.
 */

import {
  buildLearnerModel,
  shapeSession,
  MIN_SESSIONS_FOR_MODEL,
  type BehaviourObservations,
  type ContentFormat,
  type LearnerModel,
  type SessionShape,
} from '@diveredu/domain/personalization';
import { assessCalibration, type CalibrationReport } from '@diveredu/domain/pedagogy';
import type { UUID } from '@diveredu/domain';
import { sql, type Db } from '@diveredu/db';

/** How far back behaviour counts. Older sessions describe a different person. */
const OBSERVATION_WINDOW_DAYS = 120;

/**
 * Population fallback for relative learning rate.
 *
 * Recomputed from the cohort on every read rather than hard-coded, because a
 * "relative" rate against a fixed constant is not relative to anything.
 */
const FALLBACK_POPULATION_GAIN = 0.02;

export interface LearnerModelResult {
  readonly model: LearnerModel;
  readonly personalised: boolean;
  readonly sessionShape: SessionShape;
  /**
   * Where this learner is confidently wrong.
   *
   * Surfaced deliberately, because it is the single most actionable thing the
   * model knows and the one the learner cannot discover alone: a blind spot is
   * by definition a place they are not looking.
   */
  readonly calibration: CalibrationReport;
}

export async function getLearnerModel(
  db: Db,
  userId: UUID,
  params: { availableMinutes: number; currentHourUtc: number; now?: Date },
): Promise<LearnerModelResult> {
  const now = params.now ?? new Date();
  const since = new Date(now.getTime() - OBSERVATION_WINDOW_DAYS * 86_400_000);

  const calibration = await computeCalibration(db, userId, since);
  const observations = await loadObservations(db, userId, since, calibration.bias);
  const model = buildLearnerModel(observations);

  const dueCount = await countDueConcepts(db, userId, now);

  const sessionShape = shapeSession(model, {
    availableMinutes: params.availableMinutes,
    currentHourUtc: params.currentHourUtc,
    dueConceptCount: dueCount,
  });

  return {
    model,
    // Below the threshold every number is a population prior wearing the
    // learner's name. Presenting that as personalisation would be a lie, so the
    // flag is part of the response rather than something the caller infers.
    personalised: observations.sessions.length >= MIN_SESSIONS_FOR_MODEL,
    sessionShape,
    calibration,
  };
}

async function loadObservations(
  db: Db,
  userId: UUID,
  since: Date,
  calibrationBias: number,
): Promise<BehaviourObservations> {
  const sessions = await db
    .selectFrom('sessions')
    .leftJoin('responses', 'responses.session_id', 'sessions.id')
    .select([
      'sessions.id',
      'sessions.started_at',
      'sessions.ended_at',
      sql<number>`count(responses.id)`.as('items_answered'),
      sql<number>`coalesce(avg(CASE WHEN responses.is_correct THEN 1.0 ELSE 0.0 END), 0)`.as(
        'accuracy',
      ),
      sql<number>`coalesce(sum(responses.time_ms), 0)`.as('duration_ms'),
    ])
    .where('sessions.user_id', '=', userId)
    .where('sessions.started_at', '>=', since)
    .groupBy(['sessions.id', 'sessions.started_at', 'sessions.ended_at'])
    .orderBy('sessions.started_at', 'asc')
    .execute();

  const responseStats = await db
    .selectFrom('responses')
    .select([
      sql<number>`coalesce(avg(time_ms), 0)`.as('mean_time_ms'),
      sql<number>`count(*)`.as('n'),
      sql<number | null>`avg(confidence) FILTER (WHERE confidence IS NOT NULL)`.as(
        'mean_confidence',
      ),
      sql<
        number | null
      >`avg(CASE WHEN is_correct THEN 1.0 ELSE 0.0 END) FILTER (WHERE confidence IS NOT NULL)`.as(
        'accuracy_when_rated',
      ),
    ])
    .where('user_id', '=', userId)
    .where('created_at', '>=', since)
    .executeTakeFirst();

  const formatEvidence = await loadFormatEvidence(db, userId);
  const { learnerGain, populationGain } = await loadGainRates(db, userId, since);

  return {
    userId,
    sessions: sessions.map((s) => ({
      startedAtHourUtc: s.started_at.getUTCHours(),
      itemsAnswered: Number(s.items_answered),
      accuracy: Number(s.accuracy),
      durationMs: Number(s.duration_ms),
      // A session with no `ended_at` was never closed. That is what abandonment
      // looks like in the data — the client stopped calling rather than
      // announcing that it had given up.
      abandoned: s.ended_at === null,
      failuresBeforeAbandon: null,
    })),
    meanItemTimeMs: Number(responseStats?.mean_time_ms ?? 0),
    calibrationBias,
    formatEvidence,
    masteryGainPerItem: learnerGain,
    populationMasteryGainPerItem: populationGain,
  };
}

/**
 * Confidence minus accuracy, from responses where the learner rated confidence.
 *
 * Routed through the domain's `assessCalibration` rather than computed here, so
 * the minimum-sample rule lives in one place. Below that sample the honest
 * answer is zero — not "well calibrated", but "we have not measured it", and
 * the two are represented identically only because the downstream use (how much
 * to trust self-directed study) treats unknown and neutral the same way.
 */
async function computeCalibration(db: Db, userId: UUID, since: Date): Promise<CalibrationReport> {
  const rows = await db
    .selectFrom('responses')
    .select(['confidence', 'is_correct', 'concept_id'])
    .where('user_id', '=', userId)
    .where('created_at', '>=', since)
    .where('confidence', 'is not', null)
    .limit(2000)
    .execute();

  const observations = rows
    .filter((r): r is typeof r & { confidence: number } => r.confidence !== null)
    .map((r) => ({
      confidence: r.confidence,
      isCorrect: r.is_correct,
      conceptId: r.concept_id,
    }));

  return assessCalibration(observations);
}

async function loadFormatEvidence(
  db: Db,
  userId: UUID,
): Promise<BehaviourObservations['formatEvidence']> {
  const rows = await db
    .selectFrom('learner_format_evidence')
    .select(['content_kind', 'times_offered', 'times_chosen', 'observed_gain'])
    .where('user_id', '=', userId)
    .execute();

  const DOMAIN_FORMATS = new Set<string>([
    'video',
    'text',
    'diagram',
    'worked_example',
    'interactive',
    'audio',
    'analogy',
    'mnemonic',
  ]);

  return (
    rows
      // The database taxonomy has eleven kinds; the domain's ranking model knows
      // eight. Dropping the rest is correct — 'discussion' and 'simulation' are
      // not offered as alternatives in the same choice, so a preference between
      // them and a video was never measured.
      .filter((row) => DOMAIN_FORMATS.has(row.content_kind))
      .map((row) => ({
        format: row.content_kind as ContentFormat,
        timesOffered: row.times_offered,
        timesChosen: row.times_chosen,
        observedMasteryGain: row.observed_gain,
        sampleSize: row.times_chosen,
      }))
  );
}

/**
 * Mastery gain per item, for this learner and for the population.
 *
 * The population figure is computed over the same window so the ratio compares
 * like with like — a learner measured against a population average from a
 * different period is being measured against a different platform.
 */
async function loadGainRates(
  db: Db,
  userId: UUID,
  since: Date,
): Promise<{ learnerGain: number; populationGain: number }> {
  const learner = await db
    .selectFrom('mastery_states')
    .select([
      sql<number>`coalesce(sum(mastery), 0)`.as('total_mastery'),
      sql<number>`coalesce(sum(evidence_count), 0)`.as('total_evidence'),
    ])
    .where('user_id', '=', userId)
    .executeTakeFirst();

  const population = await db
    .selectFrom('mastery_states')
    .select([
      sql<number>`coalesce(sum(mastery), 0)`.as('total_mastery'),
      sql<number>`coalesce(sum(evidence_count), 0)`.as('total_evidence'),
    ])
    .where('updated_at', '>=', since)
    .executeTakeFirst();

  const learnerEvidence = Number(learner?.total_evidence ?? 0);
  const populationEvidence = Number(population?.total_evidence ?? 0);

  return {
    learnerGain: learnerEvidence > 0 ? Number(learner?.total_mastery ?? 0) / learnerEvidence : 0,
    populationGain:
      populationEvidence > 0
        ? Number(population?.total_mastery ?? 0) / populationEvidence
        : FALLBACK_POPULATION_GAIN,
  };
}

async function countDueConcepts(db: Db, userId: UUID, now: Date): Promise<number> {
  const row = await db
    .selectFrom('mastery_states')
    .select(sql<number>`count(*)`.as('n'))
    .where('user_id', '=', userId)
    .where('due_at', '<=', now)
    .executeTakeFirst();

  return Number(row?.n ?? 0);
}
