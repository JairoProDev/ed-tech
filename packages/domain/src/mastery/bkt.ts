/**
 * Bayesian Knowledge Tracing, extended.
 *
 * Classical BKT models a learner's knowledge of a skill as a hidden binary state
 * updated by Bayes' rule after each observation, with four fixed parameters
 * (prior, learn, slip, guess). It has been the workhorse of intelligent tutoring
 * since Corbett & Anderson (1995).
 *
 * Fixed slip/guess is where classical BKT breaks down in a system like ours,
 * because our items are wildly heterogeneous: community-contributed, five-option,
 * spanning primary arithmetic to medical pharmacology. Three extensions:
 *
 *   1. SLIP AND GUESS COME FROM THE ITEM, NOT A CONSTANT.
 *      `guess` is the item's own IRT `c`. `slip` falls as discrimination rises,
 *      because a sharply discriminating item is one that able learners reliably
 *      get right.
 *
 *   2. HINTS DISCOUNT THE EVIDENCE.
 *      Answering correctly after three hints is not the same event as answering
 *      cold, and treating them identically is how tutoring systems fool
 *      themselves into believing learners have mastered material.
 *
 *   3. IMPLAUSIBLE SPEED DISCOUNTS THE EVIDENCE.
 *      A correct answer in 8% of the expected time is not a demonstration of
 *      knowledge. We do not accuse anyone — we simply decline to update on it.
 *      (Accusation lives in the integrity engine, gated by human review.)
 */

import { clamp } from '../math/stats.js';
import { effectiveParameters } from '../psychometrics/irt.js';
import { Grade, TIER_WEIGHT, type IntegrityTier, type IrtParameters } from '../types.js';

/** P(a learner who did not know the concept, learns it from this attempt). */
export const P_LEARN = 0.11;

/** Hard floor on slip: even a perfect learner mis-clicks sometimes. */
const MIN_SLIP = 0.02;
const BASE_SLIP = 0.15;
const SLIP_DISCRIMINATION_COEFFICIENT = 0.05;

/** Each hint consumed adds this much to the effective guess probability. */
const HINT_GUESS_PENALTY = 0.22;
const MAX_GUESS_WITH_HINTS = 0.85;

/** Responses faster than this fraction of expected time are evidentially void. */
export const IMPLAUSIBLE_TIME_RATIO = 0.3;
const SPEED_GUESS_PENALTY = 0.3;
const MAX_GUESS_WITH_SPEED = 0.9;

export interface BktObservation {
  readonly isCorrect: boolean;
  readonly itemParams: IrtParameters;
  readonly hintsUsed: number;
  /** observed time ÷ expected time for this item. 1.0 means exactly as expected. */
  readonly timeRatio: number;
  readonly tier: IntegrityTier;
  /** Session integrity score 0..1, from the integrity engine. */
  readonly integrityWeight?: number;
}

export interface BktResult {
  readonly mastery: number;
  /** Posterior before the learning transition is applied. Used for diagnostics. */
  readonly posteriorBeforeLearning: number;
  readonly effectiveSlip: number;
  readonly effectiveGuess: number;
  /** How much this observation was allowed to move the estimate, 0..1. */
  readonly evidenceWeight: number;
}

/**
 * One BKT update.
 *
 * @param masteryPrior P(knows the concept) before this observation, 0..1.
 */
export function bktUpdate(masteryPrior: number, obs: BktObservation): BktResult {
  if (masteryPrior < 0 || masteryPrior > 1 || !Number.isFinite(masteryPrior)) {
    throw new RangeError(`bktUpdate: masteryPrior must be in [0,1], received ${masteryPrior}`);
  }
  if (obs.hintsUsed < 0) throw new RangeError('bktUpdate: hintsUsed must be non-negative');
  if (obs.timeRatio < 0) throw new RangeError('bktUpdate: timeRatio must be non-negative');

  const params = effectiveParameters(obs.itemParams);

  // ── Extension 1: item-derived slip and guess ──
  let guess = params.c;
  const slip = Math.max(MIN_SLIP, BASE_SLIP - SLIP_DISCRIMINATION_COEFFICIENT * params.a);

  // ── Extension 2: hints devalue a correct answer ──
  if (obs.isCorrect && obs.hintsUsed > 0) {
    guess = Math.min(MAX_GUESS_WITH_HINTS, guess + HINT_GUESS_PENALTY * obs.hintsUsed);
  }

  // ── Extension 3: implausible speed devalues a correct answer ──
  if (obs.isCorrect && obs.timeRatio < IMPLAUSIBLE_TIME_RATIO) {
    guess = Math.min(MAX_GUESS_WITH_SPEED, guess + SPEED_GUESS_PENALTY);
  }

  // ── Bayes ──
  let numerator: number;
  let denominator: number;
  if (obs.isCorrect) {
    numerator = masteryPrior * (1 - slip);
    denominator = numerator + (1 - masteryPrior) * guess;
  } else {
    numerator = masteryPrior * slip;
    denominator = numerator + (1 - masteryPrior) * (1 - guess);
  }
  const rawPosterior = clamp(numerator / Math.max(denominator, 1e-9), 0, 1);

  // ── Evidence weighting ──
  // A practice-tier response on a shaky session should not move the estimate as
  // far as a proctored one. We shrink the update toward the prior rather than
  // discarding it: information is information, it is just worth less.
  const tierWeight = TIER_WEIGHT[obs.tier];
  const integrityWeight = clamp(obs.integrityWeight ?? 1, 0, 1);
  const evidenceWeight = clamp(tierWeight * integrityWeight, 0, 1);

  const posterior = masteryPrior + (rawPosterior - masteryPrior) * evidenceWeight;

  // ── Learning transition ──
  // Attempting the item is itself an opportunity to learn, so an unmastered
  // learner has some chance of having just acquired the concept. Scaled by
  // evidence weight so a discarded observation does not grant free progress.
  const mastery = clamp(posterior + (1 - posterior) * P_LEARN * evidenceWeight, 0, 1);

  return {
    mastery,
    posteriorBeforeLearning: posterior,
    effectiveSlip: slip,
    effectiveGuess: guess,
    evidenceWeight,
  };
}

/**
 * Standard error of a mastery estimate.
 *
 * We report uncertainty everywhere a mastery number appears, and we refuse to
 * issue credentials when it is too wide. "87% mastery ± 22%" is not a claim we
 * are willing to put a cryptographic signature on.
 *
 * Bernoulli SE shrunk by observation count, with verified-tier evidence counted
 * double because it is the evidence a credential actually rests on.
 */
export function masteryStandardError(
  mastery: number,
  evidenceCount: number,
  verifiedCount: number,
): number {
  const effectiveN = evidenceCount + verifiedCount; // verified counts twice
  if (effectiveN <= 0) return 0.5;
  const bernoulli = Math.sqrt(Math.max(mastery * (1 - mastery), 0.01));
  return clamp(bernoulli / Math.sqrt(effectiveN), 0.01, 0.5);
}

/**
 * Derive an FSRS grade from observed behaviour.
 *
 * We never ask the learner "how well did you know that?". Self-rating is noisy,
 * it interrupts flow, and in a system where scheduling affects credential value
 * it is trivially gameable. Behaviour is the honest signal.
 */
export function deriveGrade(obs: {
  isCorrect: boolean;
  hintsUsed: number;
  timeRatio: number;
  confidence: number | null;
}): Grade {
  if (!obs.isCorrect) return Grade.Again;
  if (obs.hintsUsed >= 2) return Grade.Hard;

  // Correct but implausibly fast: do not reward it with a long interval.
  if (obs.timeRatio < IMPLAUSIBLE_TIME_RATIO) return Grade.Good;

  if (obs.hintsUsed === 1) return Grade.Hard;

  // Fast, unaided, and the learner said beforehand they were confident.
  const confident = obs.confidence !== null && obs.confidence >= 4;
  if (obs.timeRatio <= 0.7 && confident) return Grade.Easy;
  if (obs.timeRatio <= 0.55) return Grade.Easy;

  // Correct but laboured — genuine recall, hard-won.
  if (obs.timeRatio > 1.8) return Grade.Hard;

  return Grade.Good;
}
