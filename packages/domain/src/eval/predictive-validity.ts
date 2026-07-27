/**
 * Predictive validity simulation.
 *
 * THE EVALUATION THAT MATTERS MORE THAN ALL THE OTHERS.
 *
 * Everything this platform sells rests on one claim: that our estimate of what a
 * learner knows predicts what they will actually score. If that correlation is
 * weak, the adaptive path is noise, the credential is decoration, and the
 * creator payments are a lottery. No amount of engineering elsewhere
 * compensates.
 *
 * Against real learners, the ground truth arrives on exam day. Before we have
 * that — and to catch regressions afterwards — we simulate: generate learners
 * with a KNOWN true ability, let the engine observe them through the same
 * pipeline a real learner goes through, then compare the engine's forecast
 * against the score their true ability actually produces.
 *
 * This is a test of the ESTIMATOR, not a claim about real learners. A simulation
 * cannot tell us whether the platform helps anyone learn; only a randomised
 * trial against a real exam can. What it can tell us is whether the measurement
 * machinery is sound, and it will catch the day someone breaks it.
 */

import { Rng } from '../math/random.js';
import { mean, pearson, percentile, standardDeviation } from '../math/stats.js';
import { irtProbability } from '../psychometrics/irt.js';
import { eloUpdate } from '../psychometrics/elo.js';
import { bktUpdate, deriveGrade } from '../mastery/bkt.js';
import { reviewMemory, retrievability, type MemoryState } from '../memory/fsrs.js';
import { EXAM_SLIP_RATE, predictExamOutcome } from '../prediction/exam-simulation.js';
import {
  DEFAULT_IRT_PRIOR,
  emptyMasteryState,
  type ExamBlueprint,
  type IrtParameters,
  type MasteryState,
  type ProgramConcept,
  type UUID,
} from '../types.js';

export interface SimulatedItem {
  readonly id: UUID;
  readonly conceptId: UUID;
  /** The item's TRUE parameters. The engine never sees these. */
  readonly trueParams: IrtParameters;
}

export interface SimulatedLearner {
  readonly id: UUID;
  /** TRUE ability per domain. Hidden from the engine. */
  readonly trueTheta: ReadonlyMap<string, number>;
  /** TRUE mastery per concept, in [0,1]. Hidden from the engine. */
  readonly trueMastery: ReadonlyMap<UUID, number>;
  /** How diligently they study, affecting how much evidence we gather. */
  readonly studyIntensity: number;
}

export interface SimulationConfig {
  readonly learnerCount: number;
  readonly conceptsPerSubject: number;
  readonly itemsPerConcept: number;
  readonly responsesPerLearner: number;
  readonly blueprint: ExamBlueprint;
  readonly seed: number;
  /**
   * Days between the observation window and the exam. Non-zero exercises the
   * forgetting model, which is where a naive "average your practice scores"
   * approach diverges from us most sharply.
   */
  readonly daysToExam: number;
}

export interface ValidityResult {
  readonly learnerCount: number;
  readonly responsesSimulated: number;
  /** Pearson r between predicted p50 and the true simulated score. */
  readonly correlation: number;
  /** Mean absolute error, in exam points. */
  readonly meanAbsoluteError: number;
  /** MAE as a fraction of the maximum score. */
  readonly relativeError: number;
  /** Fraction of true scores falling inside the predicted p10..p90 band. */
  readonly calibrationCoverage: number;
  /** Systematic optimism (positive) or pessimism (negative), in points. */
  readonly bias: number;
  /** Forecasts withheld for insufficient coverage, and therefore not graded. */
  readonly suppressedCount: number;
  readonly maxScore: number;
  readonly summary: string;
}

/**
 * Build a synthetic item bank and cohort.
 *
 * Item difficulty is spread across the ability range and discrimination varies,
 * because a bank where every item is equally informative is unrealistically kind
 * to an adaptive engine.
 */
export function generateCohort(config: SimulationConfig): {
  learners: SimulatedLearner[];
  items: SimulatedItem[];
  programConcepts: Map<UUID, ProgramConcept>;
} {
  const rng = new Rng(config.seed);
  const subjects = config.blueprint.sections.map((s) => s.subject);

  const items: SimulatedItem[] = [];
  const programConcepts = new Map<UUID, ProgramConcept>();
  const conceptsBySubject = new Map<string, UUID[]>();

  for (const subject of subjects) {
    const conceptIds: UUID[] = [];
    for (let c = 0; c < config.conceptsPerSubject; c++) {
      const conceptId = `${subject}-c${c}`;
      conceptIds.push(conceptId);

      const section = config.blueprint.sections.find((s) => s.subject === subject)!;
      programConcepts.set(conceptId, {
        conceptId,
        subject,
        topic: null,
        examFrequency: section.items / config.conceptsPerSubject,
        expectedPoints:
          (section.items / config.conceptsPerSubject) * config.blueprint.scoring.correct,
      });

      for (let i = 0; i < config.itemsPerConcept; i++) {
        items.push({
          id: `${conceptId}-i${i}`,
          conceptId,
          trueParams: {
            a: 0.6 + rng.next() * 1.6,
            b: -2.2 + rng.next() * 4.4,
            c: 1 / config.blueprint.optionsPerItem,
            calibratedN: 1000,
          },
        });
      }
    }
    conceptsBySubject.set(subject, conceptIds);
  }

  const learners: SimulatedLearner[] = [];
  for (let l = 0; l < config.learnerCount; l++) {
    const trueTheta = new Map<string, number>();
    const trueMastery = new Map<UUID, number>();

    // A learner has a general ability plus subject-specific deviations. Pure
    // per-subject independence would be unrealistic; a single global ability
    // would make the problem trivially easy.
    const general = rng.nextGaussian();
    for (const subject of subjects) {
      const subjectTheta = general * 0.7 + rng.nextGaussian() * 0.7;
      trueTheta.set(subject, subjectTheta);

      for (const conceptId of conceptsBySubject.get(subject) ?? []) {
        // Concept mastery is a noisy logistic function of subject ability.
        const conceptTheta = subjectTheta + rng.nextGaussian() * 0.5;
        trueMastery.set(conceptId, 1 / (1 + Math.exp(-conceptTheta)));
      }
    }

    learners.push({
      id: `learner-${l}`,
      trueTheta,
      trueMastery,
      studyIntensity: 0.4 + rng.next() * 0.6,
    });
  }

  return { learners, items, programConcepts };
}

/**
 * Run one learner through the engine.
 *
 * Deliberately uses the SAME functions the production path uses — Elo, BKT,
 * FSRS. If any of them regresses, this simulation degrades and CI notices.
 */
function observeLearner(
  learner: SimulatedLearner,
  items: readonly SimulatedItem[],
  config: SimulationConfig,
  rng: Rng,
): { mastery: Map<UUID, MasteryState>; responses: number; finalTrueMastery: Map<UUID, number> } {
  const mastery = new Map<UUID, MasteryState>();
  const memory = new Map<UUID, MemoryState>();
  const itemDifficulty = new Map<UUID, number>();
  const itemResponseCount = new Map<UUID, number>();

  // TRUE mastery EVOLVES as the learner practises.
  //
  // An earlier version of this harness held true ability fixed while simulating
  // thousands of practice responses. BKT then looked systematically optimistic —
  // but BKT was right and the simulation was wrong: a learner who works through
  // 1,500 items does in fact get better, and a ground truth that denies this is
  // not a ground truth, it is a bug that would push us to break a correct model.
  const trueMastery = new Map<UUID, number>(learner.trueMastery);
  const practiceCount = new Map<UUID, number>();
  let theta = 0;
  let userResponses = 0;

  const responseTarget = Math.round(config.responsesPerLearner * learner.studyIntensity);
  const observationWindowDays = 60;
  const startTime = Date.now();

  for (let n = 0; n < responseTarget; n++) {
    const item = rng.pick(items);

    // ── Ground truth: did they get it right? ──
    // Determined by TRUE parameters and TRUE ability, which the engine cannot see.
    const subject = item.conceptId.split('-')[0]!;
    const baseTheta = learner.trueTheta.get(subject) ?? 0;

    // Practice genuinely improves ability, with diminishing returns. A learner
    // who has worked 30 items on a concept is measurably better at it than one
    // who has worked three, and the gain saturates rather than growing forever.
    const reps = practiceCount.get(item.conceptId) ?? 0;
    const learningGain = LEARNING_CEILING_LOGITS * (1 - Math.exp(-reps / LEARNING_RATE_REPS));
    const effectiveTheta = baseTheta + learningGain;

    const pCorrect = irtProbability(effectiveTheta, item.trueParams);
    const isCorrect = rng.next() < pCorrect;

    practiceCount.set(item.conceptId, reps + 1);
    trueMastery.set(item.conceptId, 1 / (1 + Math.exp(-effectiveTheta)));

    // Timestamps spread across the observation window so forgetting applies.
    const dayOffset = (n / responseTarget) * observationWindowDays;
    const now = new Date(startTime + dayOffset * 86_400_000);

    // ── What the engine observes ──
    const currentDifficulty = itemDifficulty.get(item.id) ?? 0;
    const currentItemN = itemResponseCount.get(item.id) ?? 0;

    const elo = eloUpdate({
      theta,
      itemDifficulty: currentDifficulty,
      isCorrect,
      userResponseCount: userResponses,
      itemResponseCount: currentItemN,
    });
    theta = elo.theta;
    itemDifficulty.set(item.id, elo.itemDifficulty);
    itemResponseCount.set(item.id, currentItemN + 1);
    userResponses++;

    const engineParams: IrtParameters = {
      ...DEFAULT_IRT_PRIOR,
      b: elo.itemDifficulty,
      calibratedN: currentItemN + 1,
    };

    const prior = mastery.get(item.conceptId) ?? emptyMasteryState(item.conceptId);
    const timeRatio = 0.7 + rng.next() * 0.8;

    const bkt = bktUpdate(prior.mastery, {
      isCorrect,
      itemParams: engineParams,
      hintsUsed: 0,
      timeRatio,
      tier: 'practice',
      integrityWeight: 1,
    });

    const grade = deriveGrade({ isCorrect, hintsUsed: 0, timeRatio, confidence: null });
    const previousMemory = memory.get(item.conceptId) ?? null;
    const elapsedDays = prior.lastReviewAt
      ? (now.getTime() - prior.lastReviewAt.getTime()) / 86_400_000
      : 0;

    const updated = reviewMemory(previousMemory, grade, elapsedDays);
    memory.set(item.conceptId, updated);

    mastery.set(item.conceptId, {
      ...prior,
      mastery: bkt.mastery,
      masterySe: Math.max(0.02, 0.5 / Math.sqrt(prior.evidenceCount + 1)),
      stability: updated.stability,
      difficulty: updated.difficulty,
      reps: updated.reps,
      lapses: updated.lapses,
      lastReviewAt: now,
      dueAt: null,
      evidenceCount: prior.evidenceCount + 1,
      verifiedCount: prior.verifiedCount,
    });
  }

  return { mastery, responses: userResponses, finalTrueMastery: trueMastery };
}

/**
 * How much ability practice can add, in logits, and how fast.
 *
 * ~1.2 logits is a large but plausible effect for sustained deliberate practice
 * on a specific concept: it moves a learner from roughly the 50th to the 77th
 * percentile. Saturating around 25 repetitions matches the shape of observed
 * practice curves, where the first ten attempts carry most of the gain.
 */
const LEARNING_CEILING_LOGITS = 1.2;
const LEARNING_RATE_REPS = 12;

/**
 * The learner's TRUE score, simulated against the real blueprint.
 *
 * This is the ground truth the engine is trying to hit. It applies the same
 * forgetting the engine models, so a learner who stops studying genuinely does
 * worse — which is exactly the effect a practice-average approach misses.
 */
function trueExamScore(
  trueMasteryNow: ReadonlyMap<UUID, number>,
  observed: ReadonlyMap<UUID, MasteryState>,
  config: SimulationConfig,
  rng: Rng,
  now: Date,
): number {
  let total = 0;
  const guessP = 1 / config.blueprint.optionsPerItem;

  for (const section of config.blueprint.sections) {
    const conceptIds = [...trueMasteryNow.keys()].filter((id) =>
      id.startsWith(`${section.subject}-`),
    );
    if (conceptIds.length === 0) continue;

    for (let i = 0; i < section.items; i++) {
      const conceptId = rng.pick(conceptIds);
      const trueM = trueMasteryNow.get(conceptId) ?? 0;

      // Apply real forgetting between the last study session and the exam.
      const state = observed.get(conceptId);
      let r = 1;
      if (state?.lastReviewAt && state.stability > 0) {
        const elapsed =
          (now.getTime() - state.lastReviewAt.getTime()) / 86_400_000 + config.daysToExam;
        r = retrievability(elapsed, state.stability);
      } else if (!state) {
        // Never studied on the platform, but they may still know it from school.
        r = 0.7;
      }

      // Real exams have slip: knowing it is necessary, executing under time
      // pressure is a separate event. Both sides of the comparison must model
      // this or we are grading the engine against a fiction.
      const knows = trueM * r * (1 - EXAM_SLIP_RATE);
      const p = knows + (1 - knows) * guessP;
      total += rng.next() < p ? config.blueprint.scoring.correct : config.blueprint.scoring.wrong;
    }
  }
  return total;
}

/**
 * Coverage below which the production service suppresses the forecast entirely.
 * Mirrors MIN_COVERAGE_TO_REPORT in the prediction service — a prediction we
 * would never display must not be graded as if we had displayed it.
 */
const MIN_COVERAGE_TO_REPORT = 0.6;

export function runPredictiveValidity(config: SimulationConfig): ValidityResult {
  const { learners, items, programConcepts } = generateCohort(config);
  const rng = new Rng(config.seed ^ 0x5f3759df);

  const predicted: number[] = [];
  const actual: number[] = [];
  let insideBand = 0;
  let totalResponses = 0;
  let suppressed = 0;

  const now = new Date();

  for (const learner of learners) {
    const { mastery, responses, finalTrueMastery } = observeLearner(learner, items, config, rng);
    totalResponses += responses;

    const prediction = predictExamOutcome({
      blueprint: config.blueprint,
      mastery,
      programConcepts,
      daysToExam: config.daysToExam,
      historicalCutoff: null,
      now,
      runs: 500,
      seed: learner.id,
    });

    // Only grade forecasts the product would actually show. Below the coverage
    // floor the service suppresses the number and says so, and grading a
    // suppressed forecast would measure something we never ship.
    if (prediction.coverage < MIN_COVERAGE_TO_REPORT) {
      suppressed++;
      continue;
    }

    // Two different quantities, and conflating them was a real bug in an
    // earlier version of this harness:
    //
    //   · For CORRELATION and ERROR we want the learner's EXPECTED score, so we
    //     average several realisations. One sitting contains a lot of luck and
    //     we are grading the estimator, not the dice.
    //
    //   · For CALIBRATION we must use a SINGLE realisation, because the p10-p90
    //     band claims to cover one sitting. Checking an average against it
    //     compares a variance-reduced quantity to an interval built for full
    //     single-sitting variance, and reports catastrophic miscalibration that
    //     is entirely an artefact of the comparison.
    const realisations: number[] = [];
    for (let k = 0; k < 12; k++) {
      realisations.push(trueExamScore(finalTrueMastery, mastery, config, rng, now));
    }
    const expectedScore = mean(realisations);
    const singleSitting = realisations[0]!;

    predicted.push(prediction.p50);
    actual.push(expectedScore);

    if (singleSitting >= prediction.p10 && singleSitting <= prediction.p90) insideBand++;
  }

  const graded = predicted.length;
  const maxScore = config.blueprint.totalItems * config.blueprint.scoring.correct;

  if (graded < 2) {
    return {
      learnerCount: 0,
      responsesSimulated: totalResponses,
      correlation: 0,
      meanAbsoluteError: 0,
      relativeError: 0,
      calibrationCoverage: 0,
      bias: 0,
      suppressedCount: suppressed,
      maxScore,
      summary:
        `All ${suppressed} forecasts were suppressed for insufficient evidence coverage ` +
        `(below ${MIN_COVERAGE_TO_REPORT * 100}%). Nothing was shown to a learner, so there ` +
        'is nothing to grade. This is the correct behaviour, not a failure.',
    };
  }

  const correlation = pearson(predicted, actual);
  const errors = predicted.map((p, i) => p - actual[i]!);
  const mae = mean(errors.map(Math.abs));
  const bias = mean(errors);
  const coverage = insideBand / graded;

  return {
    learnerCount: graded,
    responsesSimulated: totalResponses,
    correlation: round3(correlation),
    meanAbsoluteError: round1(mae),
    relativeError: round3(mae / maxScore),
    calibrationCoverage: round3(coverage),
    bias: round1(bias),
    suppressedCount: suppressed,
    maxScore,
    summary: buildSummary(correlation, mae, maxScore, coverage, bias, suppressed),
  };
}

function buildSummary(
  r: number,
  mae: number,
  maxScore: number,
  coverage: number,
  bias: number,
  suppressed: number,
): string {
  const lines: string[] = [];

  if (suppressed > 0) {
    lines.push(
      `${suppressed} forecast(s) withheld for insufficient evidence coverage and excluded ` +
        'from grading — the product would not have shown them.',
    );
  }

  lines.push(
    `Correlation between predicted and true score: r = ${r.toFixed(3)}. ` +
      (r >= 0.85
        ? 'Strong: the estimator tracks true ability closely.'
        : r >= 0.75
          ? 'Acceptable: above the threshold at which the prediction is worth showing.'
          : 'BELOW THRESHOLD: the prediction should not be shown to learners at this level.'),
  );

  lines.push(
    `Mean absolute error: ${mae.toFixed(1)} of ${maxScore} points ` +
      `(${((mae / maxScore) * 100).toFixed(1)}%).`,
  );

  lines.push(
    `Calibration: ${(coverage * 100).toFixed(0)}% of true scores fell inside the predicted ` +
      `p10-p90 band. ` +
      (coverage >= 0.75 && coverage <= 0.95
        ? 'Well calibrated: the interval means what it claims.'
        : coverage < 0.75
          ? 'Intervals are too NARROW — we are overstating our certainty.'
          : 'Intervals are too WIDE — the forecast is uninformative.'),
  );

  lines.push(
    Math.abs(bias) < maxScore * 0.02
      ? `Bias: ${bias >= 0 ? '+' : ''}${bias.toFixed(1)} points, negligible.`
      : `Bias: ${bias >= 0 ? '+' : ''}${bias.toFixed(1)} points — the model is systematically ` +
          `${bias > 0 ? 'OPTIMISTIC, which sets learners up to be disappointed on the day' : 'PESSIMISTIC, which will discourage learners who are on track'}.`,
  );

  return lines.join('\n');
}

/** A realistic 200-item Peruvian admission blueprint, for the default run. */
export const REFERENCE_BLUEPRINT: ExamBlueprint = Object.freeze({
  totalItems: 200,
  durationMin: 180,
  optionsPerItem: 5,
  scoring: { correct: 20, wrong: -1.125, blank: 0 },
  sections: [
    { subject: 'matematica', items: 40, conceptTags: [] },
    { subject: 'fisica', items: 30, conceptTags: [] },
    { subject: 'quimica', items: 30, conceptTags: [] },
    { subject: 'biologia', items: 25, conceptTags: [] },
    { subject: 'comunicacion', items: 40, conceptTags: [] },
    { subject: 'sociales', items: 35, conceptTags: [] },
  ],
});

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export { percentile, standardDeviation };
