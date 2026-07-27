/**
 * FSRS-5 — Free Spaced Repetition Scheduler.
 *
 * Models memory with three quantities:
 *   S — stability: days until retrievability decays to 90%.
 *   D — difficulty: how hard THIS concept is for THIS learner, 1..10.
 *   R — retrievability: probability of successful recall right now.
 *
 * R is the quantity that makes Diveredu's credential different from every other
 * credential in existence. A diploma asserts that you once knew something. It
 * says nothing about today. We can compute today.
 *
 * Reference: Ye et al., "Optimizing Spaced Repetition Schedule by Capturing the
 * Dynamics of Memory" (2023), and the open-source FSRS-5 parameterisation.
 */

import { clamp } from '../math/stats.js';
import { Grade } from '../types.js';

/**
 * FSRS-5 default weights, fitted on ~10^9 public review logs.
 *
 * These are a PRIOR, not a constant. Once a learner accumulates enough reviews
 * the analytics service refits them per-learner (and per-domain), because memory
 * for organic chemistry mechanisms genuinely behaves differently from memory for
 * Spanish orthography. `optimiseWeights` in the analytics service writes back
 * here via `FsrsWeights`.
 */
export const FSRS5_DEFAULT_WEIGHTS = Object.freeze([
  0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192, 1.01925,
  1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621,
]) satisfies readonly number[];

export type FsrsWeights = readonly number[];

/** Power-law forgetting curve exponent (FSRS-5). */
export const DECAY = -0.5;
/** Chosen so that R(t = S) = 0.9 exactly. FACTOR = 0.9^(1/DECAY) - 1 = 19/81. */
export const FACTOR = 19 / 81;

const MIN_STABILITY = 0.01;
const MAX_STABILITY = 36500; // 100 years; beyond this the model is meaningless
const MIN_DIFFICULTY = 1;
const MAX_DIFFICULTY = 10;

function w(weights: FsrsWeights, i: number): number {
  const v = weights[i];
  if (v === undefined) throw new RangeError(`FSRS weight index ${i} is out of range`);
  return v;
}

/**
 * Retrievability: P(recall | elapsed days, stability).
 *
 * The power-law form (rather than the exponential used by SM-2 and Anki's
 * classic scheduler) is the single most important empirical correction: real
 * forgetting has a much fatter tail than exponential decay predicts, which is
 * why exponential schedulers over-review old material and under-review new.
 */
export function retrievability(elapsedDays: number, stability: number): number {
  if (stability <= 0) return 0;
  if (elapsedDays <= 0) return 1;
  return clamp((1 + (FACTOR * elapsedDays) / stability) ** DECAY, 0, 1);
}

/** Days from now until retrievability falls to `targetRetention`. */
export function nextInterval(stability: number, targetRetention: number): number {
  if (targetRetention <= 0 || targetRetention >= 1) {
    throw new RangeError(`targetRetention must be in (0,1), received ${targetRetention}`);
  }
  if (stability <= 0) return 0;
  return (stability / FACTOR) * (targetRetention ** (1 / DECAY) - 1);
}

/** Stability after a learner's very first review of a concept. */
export function initialStability(
  grade: Grade,
  weights: FsrsWeights = FSRS5_DEFAULT_WEIGHTS,
): number {
  return clamp(w(weights, grade - 1), MIN_STABILITY, MAX_STABILITY);
}

/** Difficulty after the first review. */
export function initialDifficulty(
  grade: Grade,
  weights: FsrsWeights = FSRS5_DEFAULT_WEIGHTS,
): number {
  const d = w(weights, 4) - Math.exp(w(weights, 5) * (grade - 1)) + 1;
  return clamp(d, MIN_DIFFICULTY, MAX_DIFFICULTY);
}

/** Difficulty update, with mean reversion toward the "Easy" anchor. */
export function nextDifficulty(
  difficulty: number,
  grade: Grade,
  weights: FsrsWeights = FSRS5_DEFAULT_WEIGHTS,
): number {
  const deltaD = -w(weights, 6) * (grade - 3);
  // Linear damping: difficulty moves less as it approaches the bounds.
  const damped = difficulty + deltaD * ((10 - difficulty) / 9);
  // Reversion to the difficulty an "Easy" first review would have produced.
  const anchor = initialDifficulty(Grade.Easy, weights);
  const reverted = w(weights, 7) * anchor + (1 - w(weights, 7)) * damped;
  return clamp(reverted, MIN_DIFFICULTY, MAX_DIFFICULTY);
}

/** Stability after a successful recall. */
export function stabilityAfterRecall(
  stability: number,
  difficulty: number,
  r: number,
  grade: Grade,
  weights: FsrsWeights = FSRS5_DEFAULT_WEIGHTS,
): number {
  const hardPenalty = grade === Grade.Hard ? w(weights, 15) : 1;
  const easyBonus = grade === Grade.Easy ? w(weights, 16) : 1;

  const growth =
    1 +
    Math.exp(w(weights, 8)) *
      (11 - difficulty) *
      stability ** -w(weights, 9) *
      (Math.exp(w(weights, 10) * (1 - r)) - 1) *
      hardPenalty *
      easyBonus;

  return clamp(stability * growth, MIN_STABILITY, MAX_STABILITY);
}

/**
 * Stability after a lapse.
 *
 * Note it is NOT a reset to zero. Relearning something you once knew is faster
 * than learning it the first time — the "savings effect" Ebbinghaus documented
 * in 1885. Schedulers that reset to zero on every lapse waste enormous amounts
 * of learner time, which for a learner three weeks from an exam is the most
 * expensive mistake the system can make.
 */
export function stabilityAfterLapse(
  stability: number,
  difficulty: number,
  r: number,
  weights: FsrsWeights = FSRS5_DEFAULT_WEIGHTS,
): number {
  const sf =
    w(weights, 11) *
    difficulty ** -w(weights, 12) *
    ((stability + 1) ** w(weights, 13) - 1) *
    Math.exp(w(weights, 14) * (1 - r));
  // A lapse can never increase stability.
  return clamp(Math.min(sf, stability), MIN_STABILITY, MAX_STABILITY);
}

/**
 * Same-day re-review. Repeating an item minutes after seeing it produces a small
 * stability bump, not a full interval-scale one — otherwise cramming would look
 * to the model like durable learning, which is exactly the illusion we exist to
 * dispel.
 */
export function shortTermStability(
  stability: number,
  grade: Grade,
  weights: FsrsWeights = FSRS5_DEFAULT_WEIGHTS,
): number {
  return clamp(
    stability * Math.exp(w(weights, 17) * (grade - 3 + w(weights, 18))),
    MIN_STABILITY,
    MAX_STABILITY,
  );
}

export interface MemoryState {
  readonly stability: number;
  readonly difficulty: number;
  readonly reps: number;
  readonly lapses: number;
}

export interface MemoryUpdate extends MemoryState {
  /** Retrievability observed at review time. Logged; drives value-added analysis. */
  readonly retrievabilityAtReview: number;
}

/**
 * Advance a memory state by one review.
 *
 * @param elapsedDays days since the previous review of this concept.
 */
export function reviewMemory(
  current: MemoryState | null,
  grade: Grade,
  elapsedDays: number,
  weights: FsrsWeights = FSRS5_DEFAULT_WEIGHTS,
): MemoryUpdate {
  if (elapsedDays < 0) throw new RangeError('reviewMemory: elapsedDays must be non-negative');

  // First ever review of this concept.
  if (current === null || current.reps === 0) {
    return {
      stability: initialStability(grade, weights),
      difficulty: initialDifficulty(grade, weights),
      reps: 1,
      lapses: grade === Grade.Again ? 1 : 0,
      retrievabilityAtReview: 0,
    };
  }

  const r = retrievability(elapsedDays, current.stability);
  const difficulty = nextDifficulty(current.difficulty, grade, weights);

  // Same-day repeat: short-term formula, and it does not count as a lapse.
  if (elapsedDays < 1) {
    return {
      stability: shortTermStability(current.stability, grade, weights),
      difficulty,
      reps: current.reps + 1,
      lapses: current.lapses,
      retrievabilityAtReview: r,
    };
  }

  const stability =
    grade === Grade.Again
      ? stabilityAfterLapse(current.stability, difficulty, r, weights)
      : stabilityAfterRecall(current.stability, difficulty, r, grade, weights);

  return {
    stability,
    difficulty,
    reps: current.reps + 1,
    lapses: current.lapses + (grade === Grade.Again ? 1 : 0),
    retrievabilityAtReview: r,
  };
}

/** Days elapsed between two instants, fractional. */
export function elapsedDaysBetween(from: Date, to: Date): number {
  return Math.max(0, (to.getTime() - from.getTime()) / 86_400_000);
}
