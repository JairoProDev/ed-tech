/**
 * The integrity engine.
 *
 * A credential is only worth what it is hard to fake. This module decides how
 * much a body of evidence is worth, and it is the load-bearing wall under the
 * entire Layer 4 business.
 *
 * The governing principle, and it is a product decision rather than a technical
 * one: WE NEVER ACCUSE. A false positive tells an honest learner the system
 * thinks they are a cheat, and that learner never comes back — while a false
 * negative merely means one noisy data point carries less weight than it should.
 * The asymmetry is enormous. So the engine outputs a continuous weight, applied
 * silently, and only the very lowest band ever reaches a human reviewer.
 *
 * Nothing here is punitive. It is measurement of measurement quality.
 */

import { clamp } from '../math/stats.js';

export interface SessionSignals {
  readonly itemCount: number;
  /** Items answered in under 30% of their expected time. */
  readonly implausiblyFastCount: number;
  /**
   * Items where a hard question was answered correctly while easier ones on the
   * same concept were missed. The classic signature of looked-up answers.
   */
  readonly patternInversionCount: number;
  /** Times the app lost window focus during the session. */
  readonly focusLossEvents: number;
  readonly deviceChangedMidSession: boolean;
  /**
   * Maximum response-vector similarity against concurrent peers, 0..1.
   * High similarity on a randomised item order is very hard to produce honestly.
   */
  readonly peerSimilarity: number;
  /**
   * |practice accuracy − proctored accuracy| for the same learner and concepts.
   * The single most diagnostic signal we have, because it is self-referential:
   * it compares the learner against themselves under different conditions.
   */
  readonly tierDivergence: number | null;
}

export const INTEGRITY_WEIGHTS = Object.freeze({
  speedAnomaly: 0.25,
  patternInversion: 0.2,
  answerCollusion: 0.2,
  focusLoss: 0.15,
  deviceSwitch: 0.1,
  tierDivergence: 0.1,
});

export interface IntegrityAssessment {
  /** 0..1 where 1 is fully trustworthy. */
  readonly score: number;
  readonly flags: Readonly<Record<string, number>>;
  readonly band: IntegrityBand;
  readonly evidenceWeight: number;
  readonly requiresProctoredSession: boolean;
  readonly requiresHumanReview: boolean;
}

export type IntegrityBand = 'trusted' | 'reduced' | 'excluded' | 'review';

/**
 * Compute a session's integrity score.
 *
 * Short sessions are deliberately treated leniently: three items is not enough
 * to distinguish a fast, able learner from anything else, and flagging them
 * produces noise rather than signal.
 */
export function assessIntegrity(signals: SessionSignals): IntegrityAssessment {
  if (signals.itemCount <= 0) {
    return {
      score: 1,
      flags: {},
      band: 'trusted',
      evidenceWeight: 1,
      requiresProctoredSession: false,
      requiresHumanReview: false,
    };
  }

  const n = signals.itemCount;
  const flags: Record<string, number> = {};

  const speedAnomaly = clamp(signals.implausiblyFastCount / n, 0, 1);
  const patternInversion = clamp(signals.patternInversionCount / n, 0, 1);
  const focusLoss = clamp(signals.focusLossEvents / n, 0, 1);
  const deviceSwitch = signals.deviceChangedMidSession ? 1 : 0;
  const collusion = clamp(signals.peerSimilarity, 0, 1);
  const divergence = signals.tierDivergence === null ? 0 : clamp(signals.tierDivergence, 0, 1);

  if (speedAnomaly > 0) flags['speed_anomaly'] = round3(speedAnomaly);
  if (patternInversion > 0) flags['pattern_inversion'] = round3(patternInversion);
  if (focusLoss > 0) flags['focus_loss'] = round3(focusLoss);
  if (deviceSwitch > 0) flags['device_switch'] = deviceSwitch;
  if (collusion > 0) flags['answer_collusion'] = round3(collusion);
  if (divergence > 0) flags['tier_divergence'] = round3(divergence);

  const suspicion =
    INTEGRITY_WEIGHTS.speedAnomaly * speedAnomaly +
    INTEGRITY_WEIGHTS.patternInversion * patternInversion +
    INTEGRITY_WEIGHTS.answerCollusion * collusion +
    INTEGRITY_WEIGHTS.focusLoss * focusLoss +
    INTEGRITY_WEIGHTS.deviceSwitch * deviceSwitch +
    INTEGRITY_WEIGHTS.tierDivergence * divergence;

  let score = clamp(1 - suspicion, 0, 1);

  // Leniency for short sessions: shrink the penalty toward neutral.
  if (n < 10) {
    const confidence = n / 10;
    score = 1 - (1 - score) * confidence;
  }

  return { score, flags, ...applyPolicy(score) };
}

/**
 * The enforcement ladder.
 *
 * Graduated, silent at the top, human at the bottom. Note that `reduced` is
 * explicitly not communicated to the learner — telling someone "your session
 * looked slightly suspicious" is all cost and no benefit: it insults the honest
 * majority and teaches the dishonest minority exactly where the threshold sits.
 */
export function applyPolicy(score: number): {
  band: IntegrityBand;
  evidenceWeight: number;
  requiresProctoredSession: boolean;
  requiresHumanReview: boolean;
} {
  if (score >= 0.85) {
    return {
      band: 'trusted',
      evidenceWeight: 1,
      requiresProctoredSession: false,
      requiresHumanReview: false,
    };
  }
  if (score >= 0.6) {
    return {
      band: 'reduced',
      evidenceWeight: 0.5,
      requiresProctoredSession: false,
      requiresHumanReview: false,
    };
  }
  if (score >= 0.35) {
    return {
      band: 'excluded',
      evidenceWeight: 0,
      requiresProctoredSession: true,
      requiresHumanReview: false,
    };
  }
  return {
    band: 'review',
    evidenceWeight: 0,
    requiresProctoredSession: true,
    requiresHumanReview: true,
  };
}

/**
 * Response-vector similarity between two learners.
 *
 * Detects copying by looking at WRONG answers, not right ones. Two able learners
 * agreeing on correct answers is expected and carries no information. Two
 * learners independently choosing the same wrong option out of four available
 * wrong options, repeatedly, is not — it is the standard approach in exam
 * forensics and it is far more specific than raw agreement.
 */
export function responseVectorSimilarity(
  a: readonly { itemId: string; chosen: string; isCorrect: boolean }[],
  b: readonly { itemId: string; chosen: string; isCorrect: boolean }[],
): number {
  const bByItem = new Map(b.map((r) => [r.itemId, r]));

  let sharedIncorrect = 0;
  let matchingIncorrect = 0;

  for (const ra of a) {
    const rb = bByItem.get(ra.itemId);
    if (!rb) continue;
    if (ra.isCorrect || rb.isCorrect) continue;
    sharedIncorrect++;
    if (ra.chosen === rb.chosen) matchingIncorrect++;
  }

  // Fewer than 5 shared errors cannot distinguish collusion from coincidence.
  if (sharedIncorrect < 5) return 0;
  return matchingIncorrect / sharedIncorrect;
}

/**
 * Detect pattern inversion within a session.
 *
 * A learner who answers a b=1.8 item correctly while missing two b=-0.5 items on
 * the same concept has, in all likelihood, obtained the hard answer externally.
 * Genuine ability is monotone in difficulty; looked-up answers are not.
 */
export function countPatternInversions(
  responses: readonly { conceptId: string; difficulty: number; isCorrect: boolean }[],
): number {
  const byConcept = new Map<string, { difficulty: number; isCorrect: boolean }[]>();
  for (const r of responses) {
    const list = byConcept.get(r.conceptId);
    if (list) list.push(r);
    else byConcept.set(r.conceptId, [{ difficulty: r.difficulty, isCorrect: r.isCorrect }]);
  }

  let inversions = 0;
  for (const group of byConcept.values()) {
    if (group.length < 3) continue;
    for (const hard of group) {
      if (!hard.isCorrect) continue;
      // Count clearly easier items on the same concept that were missed.
      let easierMissed = 0;
      for (const other of group) {
        if (other === hard) continue;
        if (other.difficulty < hard.difficulty - 1.0 && !other.isCorrect) easierMissed++;
      }
      if (easierMissed >= 2) inversions++;
    }
  }
  return inversions;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
