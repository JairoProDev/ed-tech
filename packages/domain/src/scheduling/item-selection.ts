/**
 * Adaptive item selection.
 *
 * Given everything we know about a learner, decide what to put in front of them
 * next. This runs on every item served, so it must be fast and it must be right.
 *
 * A classical computerised adaptive test maximises Fisher information and stops
 * when the standard error is small enough. That is optimal for MEASUREMENT and
 * actively bad for LEARNING: it converges on items the learner gets right about
 * half the time, produces a demoralising experience, and never revisits anything.
 *
 * We are doing both jobs at once — measuring and teaching — so the objective is
 * a weighted composite of seven terms, each answering a different question:
 *
 *   1. desirable difficulty  "is this the right level to learn from?"
 *   2. information           "how much will this sharpen the estimate?"
 *   3. review urgency        "is something slipping away?"
 *   4. curricular value      "does this matter for the learner's actual goal?"
 *   5. prerequisite gating   "are the foundations in place?"      (hard filter)
 *   6. exposure control      "is this item getting over-circulated?"
 *   7. interleaving          "am I blocking when I should be mixing?"
 */

import { clamp } from '../math/stats.js';
import { Rng } from '../math/random.js';
import { effectiveParameters, fisherInformation, irtProbability } from '../psychometrics/irt.js';
import { exposureFactor } from '../psychometrics/quality.js';
import { retrievability } from '../memory/fsrs.js';
import {
  shouldMaintain,
  targetRetention,
  type RetentionContext,
} from '../memory/retention-policy.js';
import { assessReadiness, PREREQUISITE_THRESHOLD } from '../curriculum/readiness.js';
import type { ConceptGraph } from '../curriculum/graph.js';
import type { IrtParameters, MasteryState, ProgramConcept, UUID } from '../types.js';

/**
 * The sweet spot for learning.
 *
 * Empirically ~85% success maximises learning rate for gradient-descent-like
 * learners (Wilson et al., "The Eighty Five Percent Rule", Nature Comms 2019).
 * We target slightly below that because our items are five-option multiple
 * choice: roughly 20% of successes are guesses, so an observed 78% success rate
 * corresponds to something close to 85% genuine.
 */
export const TARGET_SUCCESS_PROBABILITY = 0.78;

export const SELECTION_WEIGHTS = Object.freeze({
  desirableDifficulty: 0.28,
  information: 0.18,
  reviewUrgency: 0.24,
  curricularValue: 0.2,
  exposurePenalty: 0.1,
});

/** Penalty applied to an item on the same concept as the previous one. */
const INTERLEAVE_PENALTY = 0.5;

/** How many top-scoring candidates enter the softmax sample. */
const SAMPLE_POOL_SIZE = 12;

export interface CandidateItem {
  readonly id: UUID;
  readonly conceptId: UUID;
  readonly params: IrtParameters;
  readonly exposureCount: number;
  readonly meanTimeMs: number | null;
}

export interface SelectionContext {
  readonly theta: number;
  readonly mastery: ReadonlyMap<UUID, MasteryState>;
  readonly graph: ConceptGraph;
  readonly programConcepts: ReadonlyMap<UUID, ProgramConcept>;
  readonly retention: Omit<
    RetentionContext,
    'conceptExpectedPoints' | 'dependentConceptCount' | 'totalPoints'
  >;
  readonly totalPoints: number;
  /** Concept of the previously served item, for interleaving. */
  readonly lastConceptId: UUID | null;
  /** Items already served this session — never repeat within a session. */
  readonly excludeItemIds: ReadonlySet<UUID>;
  readonly now: Date;
  /** Seed for reproducible sampling. Usually `${sessionId}:${position}`. */
  readonly rng: Rng;
}

export interface ScoredCandidate {
  readonly item: CandidateItem;
  readonly score: number;
  readonly breakdown: {
    readonly desirableDifficulty: number;
    readonly information: number;
    readonly reviewUrgency: number;
    readonly curricularValue: number;
    readonly exposurePenalty: number;
    readonly interleaveFactor: number;
    readonly pCorrect: number;
  };
}

/**
 * Score a single candidate. Exported so the "why this item?" debug panel and the
 * institutional audit export can show the exact arithmetic behind a selection.
 * Any adaptive system that cannot explain its choices is unauditable, and an
 * unauditable system cannot be trusted with a credential.
 */
export function scoreCandidate(item: CandidateItem, ctx: SelectionContext): ScoredCandidate | null {
  const params = effectiveParameters(item.params);
  const state = ctx.mastery.get(item.conceptId);
  const programConcept = ctx.programConcepts.get(item.conceptId);

  // ── 5. Prerequisite gate. A hard filter, not a soft penalty. ──
  const readiness = assessReadiness(item.conceptId, ctx.graph, ctx.mastery, PREREQUISITE_THRESHOLD);
  if (!readiness.ready) return null;

  const expectedPoints = programConcept?.expectedPoints ?? 0;
  const retentionCtx: RetentionContext = {
    ...ctx.retention,
    conceptExpectedPoints: expectedPoints,
    totalPoints: ctx.totalPoints,
    dependentConceptCount: ctx.graph.dependentCount(item.conceptId),
  };

  // Concepts we have deliberately decided to let decay are not served at all.
  if (!shouldMaintain(retentionCtx)) return null;

  // ── 1. Desirable difficulty ──
  const pCorrect = irtProbability(ctx.theta, params);
  const desirableDifficulty = clamp(
    1 - Math.abs(pCorrect - TARGET_SUCCESS_PROBABILITY) / TARGET_SUCCESS_PROBABILITY,
    0,
    1,
  );

  // ── 2. Information gain ──
  // Fisher information for a 3PL item peaks around 0.5·a²; normalising by that
  // keeps the term on a comparable 0..1 scale across discrimination levels.
  const rawInfo = fisherInformation(ctx.theta, params);
  const information = clamp(rawInfo / Math.max(0.5 * params.a * params.a, 1e-6), 0, 1);

  // ── 3. Review urgency ──
  let reviewUrgency = 0;
  if (state && state.lastReviewAt !== null && state.stability > 0) {
    const elapsed = (ctx.now.getTime() - state.lastReviewAt.getTime()) / 86_400_000;
    const currentR = retrievability(elapsed, state.stability);
    const target = targetRetention(retentionCtx);
    reviewUrgency = clamp(target - currentR, 0, 1);
  } else if (state && state.mastery > 0 && state.lastReviewAt === null) {
    reviewUrgency = 0;
  } else if (!state) {
    // Never seen. Not "urgent" (nothing is decaying) but it is new material,
    // and new material is what curricular value is for.
    reviewUrgency = 0;
  }

  // ── 4. Curricular value ──
  // Normalised against 20 points, roughly one full exam question's worth on a
  // 200-item / 20-points-per-item blueprint.
  const curricularValue = clamp(expectedPoints / 20, 0, 1);

  // ── 6. Exposure control ──
  const exposurePenalty = 1 - exposureFactor(item.exposureCount);

  // ── 7. Interleaving ──
  // Blocked practice feels better and works worse. Mixing concepts forces
  // retrieval of the discrimination "which method applies here?", which is the
  // skill an exam actually tests.
  const interleaveFactor = item.conceptId === ctx.lastConceptId ? INTERLEAVE_PENALTY : 1;

  const score =
    (SELECTION_WEIGHTS.desirableDifficulty * desirableDifficulty +
      SELECTION_WEIGHTS.information * information +
      SELECTION_WEIGHTS.reviewUrgency * reviewUrgency +
      SELECTION_WEIGHTS.curricularValue * curricularValue -
      SELECTION_WEIGHTS.exposurePenalty * exposurePenalty) *
    interleaveFactor;

  return {
    item,
    score,
    breakdown: {
      desirableDifficulty,
      information,
      reviewUrgency,
      curricularValue,
      exposurePenalty,
      interleaveFactor,
      pCorrect,
    },
  };
}

/**
 * Select the next item.
 *
 * We sample from the top pool rather than taking the argmax, for two reasons
 * that are both about system integrity rather than pedagogy:
 *   - Determinism across learners would mean every learner in a cohort sees the
 *     same sequence, which makes collusion trivial.
 *   - Pure argmax starves the tail of the item bank, so newly contributed items
 *     never accumulate the responses they need to become calibrated.
 */
export function selectNextItem(
  candidates: readonly CandidateItem[],
  ctx: SelectionContext,
): ScoredCandidate | null {
  const scored: ScoredCandidate[] = [];
  for (const item of candidates) {
    if (ctx.excludeItemIds.has(item.id)) continue;
    const s = scoreCandidate(item, ctx);
    if (s !== null) scored.push(s);
  }
  if (scored.length === 0) return null;

  scored.sort((a, b) => b.score - a.score);
  const pool = scored.slice(0, SAMPLE_POOL_SIZE);

  // Softmax over the pool. Temperature 0.15 keeps selection strongly biased
  // toward the best candidates while retaining genuine variety.
  const TEMPERATURE = 0.15;
  const top = pool[0]!.score;
  const weights = pool.map((c) => Math.exp((c.score - top) / TEMPERATURE));

  return pool[ctx.rng.weightedIndex(weights)]!;
}

/**
 * Build a whole session up front.
 *
 * Required for offline mode (architectural rule #4): the mobile client must be
 * able to run a complete practice session with no network. We therefore simulate
 * the selection loop server-side, assuming each item is answered as the model
 * expects, and ship the resulting queue plus enough parameters for the client to
 * score locally and reconcile on sync.
 */
export function buildSessionQueue(
  candidates: readonly CandidateItem[],
  ctx: SelectionContext,
  length: number,
): readonly ScoredCandidate[] {
  if (length <= 0) throw new RangeError('session length must be positive');

  const queue: ScoredCandidate[] = [];
  const excluded = new Set(ctx.excludeItemIds);
  let lastConceptId = ctx.lastConceptId;
  let theta = ctx.theta;

  for (let i = 0; i < length; i++) {
    const stepCtx: SelectionContext = {
      ...ctx,
      excludeItemIds: excluded,
      lastConceptId,
      theta,
    };
    const chosen = selectNextItem(candidates, stepCtx);
    if (chosen === null) break;

    queue.push(chosen);
    excluded.add(chosen.item.id);
    lastConceptId = chosen.item.conceptId;

    // Advance theta by its expected movement so later picks in the queue are
    // calibrated to where the learner will plausibly be, not where they started.
    const p = chosen.breakdown.pCorrect;
    theta += 0.06 * (p - TARGET_SUCCESS_PROBABILITY);
  }

  return queue;
}
