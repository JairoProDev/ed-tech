/**
 * Item Response Theory — 3-parameter logistic model.
 *
 * This is the measurement backbone. Everything downstream (adaptive selection,
 * score prediction, credential level) is denominated in the theta scale defined
 * here, which is what lets a learner's ability estimated on UNSAAC algebra items
 * be compared against items authored for a Peruvian secondary-school curriculum
 * or a medical physiology module. One scale, one meaning.
 */

import { clamp, logistic } from '../math/stats.js';
import {
  DEFAULT_IRT_PRIOR,
  MIN_RESPONSES_FOR_FULL_CALIBRATION,
  type IrtParameters,
} from '../types.js';

/**
 * P(correct | theta) = c + (1 - c) * logistic(a * (theta - b))
 *
 * The `c` floor matters enormously for our wedge: with 5 options a learner who
 * knows nothing still scores ~20%. A model without it systematically overstates
 * ability at the bottom of the distribution — precisely the learners whose
 * study plan we most need to get right.
 */
export function irtProbability(thetaValue: number, p: IrtParameters): number {
  const { a, b, c } = p;
  return c + (1 - c) * logistic(a * (thetaValue - b));
}

/**
 * Fisher information: how much a given item tells us about a learner at a given
 * ability. Maximised near b (adjusted upward by guessing). This is the "how much
 * do I learn from asking this?" term in adaptive selection.
 */
export function fisherInformation(thetaValue: number, p: IrtParameters): number {
  const { a, c } = p;
  const prob = irtProbability(thetaValue, p);
  if (prob <= c || prob >= 1) return 0;

  const q = 1 - prob;
  // I(θ) = a² · (P-c)²·Q / ((1-c)²·P)
  const numerator = a * a * (prob - c) ** 2 * q;
  const denominator = (1 - c) ** 2 * prob;
  return denominator === 0 ? 0 : numerator / denominator;
}

/** Effective parameters for an item, holding a/c at prior until identifiable. */
export function effectiveParameters(p: IrtParameters): IrtParameters {
  if (p.calibratedN >= MIN_RESPONSES_FOR_FULL_CALIBRATION) return p;
  return {
    a: DEFAULT_IRT_PRIOR.a,
    b: p.b, // Elo moves b from response one; a and c need volume.
    c: DEFAULT_IRT_PRIOR.c,
    calibratedN: p.calibratedN,
  };
}

export interface ScoredResponse {
  readonly params: IrtParameters;
  readonly isCorrect: boolean;
}

const THETA_MIN = -4;
const THETA_MAX = 4;

/**
 * Expected A Posteriori ability estimate with a N(0,1) prior.
 *
 * We use EAP rather than maximum likelihood for three reasons that are practical,
 * not academic:
 *   - MLE is undefined for an all-correct or all-incorrect response vector, which
 *     is the single most common case in a learner's first session.
 *   - EAP returns a posterior SD for free, and we need that uncertainty to decide
 *     whether a credential may be issued at all.
 *   - The prior regularises the tiny-sample estimates that dominate early usage.
 *
 * Implemented by quadrature over a fixed grid: fast, allocation-light, and
 * deterministic, so the same responses always yield the same theta.
 */
export function estimateTheta(
  responses: readonly ScoredResponse[],
  gridPoints = 61,
): { theta: number; se: number } {
  if (gridPoints < 5) throw new RangeError('estimateTheta needs at least 5 grid points');
  if (responses.length === 0) return { theta: 0, se: 1 };

  const step = (THETA_MAX - THETA_MIN) / (gridPoints - 1);

  // Work in log-space; a 200-item vector underflows float64 otherwise.
  const logPosterior = new Float64Array(gridPoints);
  let maxLog = Number.NEGATIVE_INFINITY;

  for (let g = 0; g < gridPoints; g++) {
    const t = THETA_MIN + g * step;
    // log N(0,1) prior, dropping the constant term (normalised away below).
    let acc = -0.5 * t * t;
    for (const r of responses) {
      const p = clamp(irtProbability(t, effectiveParameters(r.params)), 1e-9, 1 - 1e-9);
      acc += r.isCorrect ? Math.log(p) : Math.log(1 - p);
    }
    logPosterior[g] = acc;
    if (acc > maxLog) maxLog = acc;
  }

  let norm = 0;
  const weights = new Float64Array(gridPoints);
  for (let g = 0; g < gridPoints; g++) {
    const w = Math.exp(logPosterior[g]! - maxLog);
    weights[g] = w;
    norm += w;
  }
  if (norm === 0 || !Number.isFinite(norm)) return { theta: 0, se: 1 };

  let m1 = 0;
  for (let g = 0; g < gridPoints; g++) {
    m1 += (THETA_MIN + g * step) * (weights[g]! / norm);
  }

  let m2 = 0;
  for (let g = 0; g < gridPoints; g++) {
    m2 += (THETA_MIN + g * step - m1) ** 2 * (weights[g]! / norm);
  }

  return { theta: m1, se: Math.sqrt(m2) };
}

/**
 * Test information at a given ability — the sum of item informations.
 * Its reciprocal square root is the conditional standard error of measurement,
 * which is the number that decides whether a proctored assessment was long
 * enough to certify.
 */
export function testInformation(
  thetaValue: number,
  items: readonly IrtParameters[],
): number {
  let acc = 0;
  for (const p of items) acc += fisherInformation(thetaValue, effectiveParameters(p));
  return acc;
}

/** Conditional standard error of measurement. Infinite when no information. */
export function standardErrorOfMeasurement(
  thetaValue: number,
  items: readonly IrtParameters[],
): number {
  const info = testInformation(thetaValue, items);
  return info <= 0 ? Number.POSITIVE_INFINITY : 1 / Math.sqrt(info);
}

/**
 * Reliability of a fixed form at a given ability, expressed on the familiar
 * 0..1 scale so institutional partners can compare it against the alpha
 * coefficients they already report.
 */
export function marginalReliability(
  thetaValue: number,
  items: readonly IrtParameters[],
): number {
  const info = testInformation(thetaValue, items);
  if (info <= 0) return 0;
  const errorVariance = 1 / info;
  return clamp(1 - errorVariance / (1 + errorVariance), 0, 1);
}
