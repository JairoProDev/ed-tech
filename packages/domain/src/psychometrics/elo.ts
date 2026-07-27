/**
 * Dual-speed item calibration.
 *
 * The problem: a freshly contributed item has no parameters, but we must be able
 * to serve it — and learn from it — immediately. Waiting for a nightly batch job
 * means community contributions are dead weight for 24 hours, which kills the
 * contribution loop.
 *
 * The solution, two clocks running at once:
 *
 *   SPEED 1 (this file) — Elo. Updates on every single response, O(1), runs
 *   inline in the request. Moves item difficulty `b` and learner ability `theta`
 *   toward each other. Rough but immediate.
 *
 *   SPEED 2 — IRT 3PL marginal maximum likelihood, batch, in the Python
 *   analytics service. Estimates a, b and c jointly once an item has enough
 *   responses. Precise but slow.
 *
 * Elo seeds IRT; IRT overwrites Elo. Neither is ever hand-authored.
 */

import { logistic } from '../math/stats.js';
import { MIN_RESPONSES_FOR_FULL_CALIBRATION, type IrtParameters } from '../types.js';

/** Base learning rates. Tuned so a first response moves an estimate visibly. */
export const K_USER_BASE = 0.2;
export const K_ITEM_BASE = 0.3;

/**
 * Experience half-lives. A learner's ability settles faster than an item's
 * difficulty because a learner generates many responses while each item sees
 * responses from a heterogeneous crowd.
 */
const USER_EXPERIENCE_SCALE = 60;
const ITEM_EXPERIENCE_SCALE = 120;

export interface EloUpdate {
  readonly theta: number;
  readonly itemDifficulty: number;
  /** The model's pre-response expectation. Surfaced for observability. */
  readonly expected: number;
}

/**
 * One online update.
 *
 * K decays with experience: a brand-new estimate should sprint toward the truth,
 * a mature one should barely move. Without this decay a single lucky guess on
 * response 5,000 would visibly shift a well-calibrated item.
 */
export function eloUpdate(params: {
  theta: number;
  itemDifficulty: number;
  isCorrect: boolean;
  userResponseCount: number;
  itemResponseCount: number;
  /**
   * Evidential weight of this response, 0..1. Low-integrity sessions still
   * inform calibration, but proportionally less. This is how we accept
   * community-scale practice data without letting it corrupt the scale.
   */
  weight?: number;
}): EloUpdate {
  const {
    theta,
    itemDifficulty,
    isCorrect,
    userResponseCount,
    itemResponseCount,
    weight = 1,
  } = params;

  if (userResponseCount < 0 || itemResponseCount < 0) {
    throw new RangeError('eloUpdate: response counts must be non-negative');
  }
  if (weight < 0 || weight > 1) {
    throw new RangeError('eloUpdate: weight must be within [0,1]');
  }

  const expected = logistic(theta - itemDifficulty);
  const outcome = isCorrect ? 1 : 0;
  const surprise = outcome - expected;

  const kUser = (K_USER_BASE / (1 + userResponseCount / USER_EXPERIENCE_SCALE)) * weight;
  const kItem = (K_ITEM_BASE / (1 + itemResponseCount / ITEM_EXPERIENCE_SCALE)) * weight;

  return {
    theta: theta + kUser * surprise,
    // Note the sign: a correct answer makes the item look EASIER.
    itemDifficulty: itemDifficulty - kItem * surprise,
    expected,
  };
}

/**
 * Fold an Elo difficulty back into an IRT parameter set.
 *
 * Until an item clears the calibration threshold we keep a=1 and c=1/options,
 * because a and c are simply not identifiable from a handful of responses.
 * Pretending otherwise produces confident nonsense.
 */
export function eloToIrt(
  eloDifficulty: number,
  responseCount: number,
  optionsPerItem: number,
): IrtParameters {
  if (optionsPerItem < 2) throw new RangeError('optionsPerItem must be at least 2');
  return {
    a: 1.0,
    b: eloDifficulty,
    c: 1 / optionsPerItem,
    calibratedN: Math.min(responseCount, MIN_RESPONSES_FOR_FULL_CALIBRATION - 1),
  };
}

/**
 * Cold-start difficulty for a brand-new item.
 *
 * We do NOT ask the author how hard they think it is — self-reported difficulty
 * is anchored to the author's own expertise and is reliably wrong. Instead we
 * start from the mean difficulty of already-calibrated items on the same
 * concept, which is a genuine empirical prior, and fall back to 0 (population
 * median ability) when the concept is itself new.
 */
export function coldStartDifficulty(
  calibratedSiblingDifficulties: readonly number[],
): number {
  if (calibratedSiblingDifficulties.length === 0) return 0;
  let acc = 0;
  for (const b of calibratedSiblingDifficulties) acc += b;
  return acc / calibratedSiblingDifficulties.length;
}
