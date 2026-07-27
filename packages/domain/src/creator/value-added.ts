/**
 * Causal value-added measurement for explanations.
 *
 * THE PROBLEM: how do you know teacher A explains better than teacher B?
 *
 * THE NAIVE ANSWER, which every content platform on earth uses: compare outcomes
 * of learners who consumed each. This is fatally confounded. If stronger learners
 * gravitate to A, A looks better while teaching nothing. Selection bias does not
 * shrink with sample size — a hundred million views of biased data is still
 * biased, just precisely so.
 *
 * THE DIVEREDU ANSWER: stratified randomisation. When two or more explanations
 * exist for a concept, a fixed minority of traffic is randomly assigned within
 * the learner's prior-mastery stratum. Only that arm is used to estimate causal
 * effect. It is a permanent, running randomised controlled trial across the
 * entire catalogue.
 *
 * WHY THIS IS THE DEEPEST MOAT WE HAVE:
 *   - A teacher who genuinely teaches better earns multiples of one who does not,
 *     at identical view counts. The best pedagogical talent has a financial
 *     reason to be here and none to leave.
 *   - It cannot be gamed by marketing. Bring a million followers; if they do not
 *     learn, the bonus does not pay.
 *   - It requires scale to compute. A competitor with 500 users has no power to
 *     replicate it. The barrier grows as we grow.
 *   - It yields a dataset that exists nowhere else and cannot be bought: which
 *     explanation of which concept works best for which learner profile.
 */

import { mean, weightedMean, weightedStandardError } from '../math/stats.js';
import { Rng, seededRng } from '../math/random.js';
import type { UUID } from '../types.js';

/** Fraction of traffic assigned randomly. Enough power, small UX cost. */
export const RANDOM_ARM_FRACTION = 0.25;

/** Minimum assignments before any causal claim — or any bonus — is made. */
export const MIN_SAMPLE_FOR_INFERENCE = 120;

/** Minimum per-stratum sample for that stratum to contribute. */
export const MIN_STRATUM_SAMPLE = 30;

export type MasteryStratum = 'low' | 'mid' | 'high';

/**
 * Stratification is not optional decoration.
 *
 * An explanation that is superb for beginners and useless for advanced learners
 * has a near-zero pooled effect, which is both wrong and unfair. Stratifying
 * recovers the real, heterogeneous effect — and lets us route each explanation
 * to the learners it actually helps.
 */
export function masteryStratum(mastery: number): MasteryStratum {
  if (mastery < 0.35) return 'low';
  if (mastery < 0.7) return 'mid';
  return 'high';
}

export interface ExplanationCandidate {
  readonly id: UUID;
  readonly creatorId: UUID;
  readonly styleTags: readonly string[];
  /** Current causal estimate, null when not yet identified. */
  readonly valueAdded: number | null;
  readonly valueAddedSe: number | null;
  readonly vaSampleSize: number;
}

export interface AssignmentResult {
  readonly explanationId: UUID;
  readonly arm: 'random' | 'chosen' | 'none';
  readonly stratum: MasteryStratum;
}

/**
 * Assign an explanation to a learner.
 *
 * Seeded by (userId, conceptId, epoch) so the assignment is REPRODUCIBLE. Months
 * later, when a creator disputes a payout, we can replay the exact assignment
 * that produced it. An unauditable payment system is one nobody trusts.
 */
export function assignExplanation(params: {
  userId: UUID;
  conceptId: UUID;
  mastery: number;
  candidates: readonly ExplanationCandidate[];
  /** Rotates the assignment stream, e.g. an ISO week. Prevents permanent lock-in. */
  epoch: string;
  /** Ranking used for the non-random 75%. */
  preferenceRanker?: (
    candidates: readonly ExplanationCandidate[],
  ) => readonly ExplanationCandidate[];
}): AssignmentResult | null {
  const { userId, conceptId, mastery, candidates, epoch } = params;
  if (candidates.length === 0) return null;

  const stratum = masteryStratum(mastery);

  if (candidates.length === 1) {
    return { explanationId: candidates[0]!.id, arm: 'none', stratum };
  }

  const rng: Rng = seededRng(userId, conceptId, epoch);

  if (rng.next() < RANDOM_ARM_FRACTION) {
    return { explanationId: rng.pick(candidates).id, arm: 'random', stratum };
  }

  const ranked = params.preferenceRanker
    ? params.preferenceRanker(candidates)
    : rankByEstimatedEffect(candidates);

  return { explanationId: (ranked[0] ?? candidates[0]!).id, arm: 'chosen', stratum };
}

/**
 * Ranking for the non-experimental majority of traffic.
 *
 * Uses the LOWER confidence bound rather than the point estimate — the classic
 * pessimism-under-uncertainty rule. An explanation with va=0.30 ± 0.28 is not
 * better than one with va=0.18 ± 0.03, and ranking by point estimate would
 * systematically promote noisy small-sample content over reliably good content.
 */
export function rankByEstimatedEffect(
  candidates: readonly ExplanationCandidate[],
): readonly ExplanationCandidate[] {
  return [...candidates].sort((a, b) => lowerBound(b) - lowerBound(a));
}

function lowerBound(c: ExplanationCandidate): number {
  if (c.valueAdded === null || c.vaSampleSize < MIN_SAMPLE_FOR_INFERENCE) {
    // Unmeasured content gets a small optimistic prior so it receives enough
    // traffic to become measurable. Without this, new creators never start.
    return 0.02;
  }
  return c.valueAdded - (c.valueAddedSe ?? 0);
}

export interface AssignmentOutcome {
  readonly stratum: MasteryStratum;
  /** Mastery change in the 72h after exposure, on unseen items. */
  readonly masteryDelta: number;
}

export interface ValueAddedEstimate {
  readonly valueAdded: number | null;
  readonly standardError: number | null;
  readonly sampleSize: number;
  readonly perStratum: readonly {
    stratum: MasteryStratum;
    effect: number;
    n: number;
  }[];
  readonly reason: string;
}

/**
 * Estimate causal value-added from the random arm only.
 *
 * Outcome is mastery change over the 72 hours after exposure, measured on items
 * the learner had NOT previously seen. Using unseen items matters: measuring on
 * seen items would reward explanations that happen to drill the specific
 * questions rather than teach the concept.
 */
export function estimateValueAdded(
  treated: readonly AssignmentOutcome[],
  /** Counterfactual baseline delta per stratum: learners who saw a different explanation. */
  baselineByStratum: ReadonlyMap<MasteryStratum, number>,
): ValueAddedEstimate {
  if (treated.length < MIN_SAMPLE_FOR_INFERENCE) {
    return {
      valueAdded: null,
      standardError: null,
      sampleSize: treated.length,
      perStratum: [],
      reason: `insufficient sample: ${treated.length}/${MIN_SAMPLE_FOR_INFERENCE} random-arm assignments`,
    };
  }

  const grouped = new Map<MasteryStratum, number[]>();
  for (const o of treated) {
    const list = grouped.get(o.stratum);
    if (list) list.push(o.masteryDelta);
    else grouped.set(o.stratum, [o.masteryDelta]);
  }

  const effects: number[] = [];
  const weights: number[] = [];
  const perStratum: { stratum: MasteryStratum; effect: number; n: number }[] = [];

  for (const [stratum, deltas] of grouped) {
    if (deltas.length < MIN_STRATUM_SAMPLE) continue;
    const baseline = baselineByStratum.get(stratum);
    if (baseline === undefined) continue;

    const effect = mean(deltas) - baseline;
    effects.push(effect);
    weights.push(deltas.length);
    perStratum.push({ stratum, effect: round4(effect), n: deltas.length });
  }

  if (effects.length === 0) {
    return {
      valueAdded: null,
      standardError: null,
      sampleSize: treated.length,
      perStratum: [],
      reason: 'no stratum reached the minimum sample with a valid baseline',
    };
  }

  const va = weightedMean(effects, weights);
  // A single stratum gives no between-stratum variance, so we fall back to the
  // within-stratum standard error rather than reporting infinite uncertainty.
  const se =
    effects.length === 1
      ? standardErrorOfSingleStratum(grouped)
      : weightedStandardError(effects, weights);

  return {
    valueAdded: round4(va),
    standardError: round4(se),
    sampleSize: treated.length,
    perStratum,
    reason: `estimated from ${treated.length} random-arm assignments across ${effects.length} strata`,
  };
}

function standardErrorOfSingleStratum(grouped: ReadonlyMap<MasteryStratum, number[]>): number {
  for (const deltas of grouped.values()) {
    if (deltas.length < MIN_STRATUM_SAMPLE) continue;
    const m = mean(deltas);
    let acc = 0;
    for (const d of deltas) acc += (d - m) ** 2;
    const variance = acc / (deltas.length - 1);
    return Math.sqrt(variance / deltas.length);
  }
  return Number.POSITIVE_INFINITY;
}

function round4(n: number): number {
  return Number.isFinite(n) ? Math.round(n * 10000) / 10000 : n;
}
