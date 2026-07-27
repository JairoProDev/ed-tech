/**
 * Automated item quality control.
 *
 * This module is the reason Diveredu can accept community-contributed content at
 * scale without hiring an army of moderators. Human review does not scale past a
 * few thousand items; statistics does. Every published item is continuously
 * re-examined against its own response data, and bad items are demoted
 * automatically.
 *
 * The four failure modes we detect, in order of how much damage they do:
 *
 *   1. MISKEYED  — the marked "correct" option is actually wrong. Catastrophic:
 *      it teaches the wrong thing AND penalises the learners who know best.
 *      Signature: negative point-biserial (the strongest students get it "wrong").
 *   2. NOISE     — the item does not discriminate at all (a < 0.4). It burns the
 *      learner's time and contributes nothing to the ability estimate.
 *   3. TRIVIAL   — nearly everyone gets it right (p > 0.95). Zero information.
 *   4. AMBIGUOUS — nearly everyone gets it wrong (p < 0.15) without it being
 *      genuinely hard: usually a badly worded stem or two defensible answers.
 */

import {
  MIN_RESPONSES_FOR_FULL_CALIBRATION,
  type IrtParameters,
  type ItemQualityReport,
  type ItemStatistics,
} from '../types.js';

export const QC_THRESHOLDS = Object.freeze({
  /** Below this discrimination the item is statistical noise. */
  minDiscrimination: 0.4,
  /** Discrimination band that warrants watching but not retiring. */
  monitorDiscrimination: 0.65,
  maxPValue: 0.95,
  minPValue: 0.15,
  /** Any negative point-biserial is a miskey suspect. */
  miskeyPointBiserial: 0.0,
  /** Weak-but-positive discrimination index worth flagging. */
  weakPointBiserial: 0.15,
  /** Responses required before we are willing to retire anything. */
  minResponsesToJudge: 60,
});

/**
 * Evaluate one item. Pure: takes statistics, returns a verdict and the reasons.
 *
 * Deliberately conservative. Retiring a good item costs us content; keeping a bad
 * item costs us a learner's trust — but retiring on thin data costs us BOTH,
 * because contributors stop contributing when their work vanishes arbitrarily.
 * Hence `minResponsesToJudge`.
 */
export function assessItemQuality(
  stats: ItemStatistics,
  params: IrtParameters | null,
): ItemQualityReport {
  const reasons: string[] = [];
  let suspectedMiskey = false;

  if (stats.responseCount < QC_THRESHOLDS.minResponsesToJudge) {
    return {
      verdict: 'healthy',
      reasons: [
        `insufficient data to judge (${stats.responseCount}/${QC_THRESHOLDS.minResponsesToJudge} responses)`,
      ],
      suspectedMiskey: false,
    };
  }

  // ── 1. Miskey detection. Highest severity, checked first. ──
  if (stats.pointBiserial < QC_THRESHOLDS.miskeyPointBiserial) {
    suspectedMiskey = true;
    reasons.push(
      `negative point-biserial (${stats.pointBiserial.toFixed(3)}): stronger learners are ` +
        'answering this "incorrectly", which usually means the answer key is wrong',
    );
  } else if (stats.pointBiserial < QC_THRESHOLDS.weakPointBiserial) {
    reasons.push(
      `weak point-biserial (${stats.pointBiserial.toFixed(3)}): item barely tracks ability`,
    );
  }

  // ── 2. Discrimination, only once IRT is identifiable. ──
  let lowDiscrimination = false;
  if (params && params.calibratedN >= MIN_RESPONSES_FOR_FULL_CALIBRATION) {
    if (params.a < QC_THRESHOLDS.minDiscrimination) {
      lowDiscrimination = true;
      reasons.push(
        `discrimination a=${params.a.toFixed(3)} below ${QC_THRESHOLDS.minDiscrimination}: ` +
          'the item does not separate learners who know from those who do not',
      );
    } else if (params.a < QC_THRESHOLDS.monitorDiscrimination) {
      reasons.push(`marginal discrimination a=${params.a.toFixed(3)}`);
    }
  }

  // ── 3 & 4. Information content. ──
  const trivial = stats.pValue > QC_THRESHOLDS.maxPValue;
  const tooHard = stats.pValue < QC_THRESHOLDS.minPValue;

  if (trivial) {
    reasons.push(
      `p-value ${stats.pValue.toFixed(3)} above ${QC_THRESHOLDS.maxPValue}: almost everyone ` +
        'answers correctly, so the item carries no information',
    );
  }
  if (tooHard) {
    reasons.push(
      `p-value ${stats.pValue.toFixed(3)} below ${QC_THRESHOLDS.minPValue}: near-universal ` +
        'failure usually indicates an ambiguous stem or a second defensible answer',
    );
  }

  const verdict: ItemQualityReport['verdict'] = suspectedMiskey
    ? 'retire'
    : lowDiscrimination || trivial || tooHard
      ? 'retire'
      : reasons.length > 0
        ? 'monitor'
        : 'healthy';

  return {
    verdict,
    reasons:
      verdict === 'healthy' && reasons.length === 0 ? ['all quality checks passed'] : reasons,
    suspectedMiskey,
  };
}

/**
 * Distractor analysis.
 *
 * The secondary payoff of calibration, and the thing that turns a wrong answer
 * into a teaching moment. Knowing a learner "failed quadratic equations" is
 * nearly useless. Knowing they picked option B — which is exactly what you get
 * when you flip the sign of the discriminant — tells us which explanation to
 * serve next.
 *
 * A distractor is WORKING when weaker learners choose it more than stronger ones.
 * A distractor chosen preferentially by strong learners is a red flag: either it
 * is defensibly correct, or the key is wrong.
 */
export interface DistractorStats {
  readonly option: string;
  readonly selectionCount: number;
  /** Mean ability of the learners who chose this option. */
  readonly meanThetaOfChoosers: number;
}

export interface DistractorReport {
  readonly option: string;
  readonly selectionRate: number;
  readonly meanThetaOfChoosers: number;
  readonly status: 'working' | 'implausible' | 'attracts_strong_learners';
  readonly note: string;
}

export function analyseDistractors(
  distractors: readonly DistractorStats[],
  correctOptionMeanTheta: number,
  totalResponses: number,
): readonly DistractorReport[] {
  if (totalResponses <= 0) throw new RangeError('analyseDistractors: totalResponses must be > 0');

  return distractors.map((d): DistractorReport => {
    const selectionRate = d.selectionCount / totalResponses;

    // Chosen by almost nobody: it is not a plausible misconception, so it wastes
    // an option slot and inflates the effective guessing rate.
    if (selectionRate < 0.03) {
      return {
        option: d.option,
        selectionRate,
        meanThetaOfChoosers: d.meanThetaOfChoosers,
        status: 'implausible',
        note:
          `chosen by ${(selectionRate * 100).toFixed(1)}% of learners; not a plausible ` +
          "misconception — replacing it would raise the item's information",
      };
    }

    // Strong learners are picking a distractor over the key.
    if (d.meanThetaOfChoosers > correctOptionMeanTheta) {
      return {
        option: d.option,
        selectionRate,
        meanThetaOfChoosers: d.meanThetaOfChoosers,
        status: 'attracts_strong_learners',
        note:
          'learners choosing this option are on average MORE able than those choosing the ' +
          'key; review whether this option is also defensible or whether the key is wrong',
      };
    }

    return {
      option: d.option,
      selectionRate,
      meanThetaOfChoosers: d.meanThetaOfChoosers,
      status: 'working',
      note:
        `functioning distractor: captures ${(selectionRate * 100).toFixed(1)}% of responses, ` +
        'drawn from lower-ability learners as intended',
    };
  });
}

/**
 * Exposure control.
 *
 * An item seen by everyone becomes an item shared on WhatsApp. We track exposure
 * and taper an item's selection probability as it approaches its budget, rather
 * than cutting it off abruptly (which would produce a visible cliff that is
 * itself informative to anyone probing the system).
 */
export function exposureFactor(exposureCount: number, budget = 50_000): number {
  if (budget <= 0) throw new RangeError('exposure budget must be positive');
  if (exposureCount <= 0) return 1;
  const ratio = exposureCount / budget;
  if (ratio >= 1) return 0.05; // never exactly zero: retains a trickle for recalibration
  return Math.max(0.05, 1 - ratio ** 2);
}
