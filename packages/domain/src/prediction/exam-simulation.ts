/**
 * Outcome prediction by Monte Carlo simulation of the real assessment.
 *
 * This produces the single number the entire product is built to earn the right
 * to say: "if you sat the exam tomorrow, you would score X, and your probability
 * of admission is Y%."
 *
 * Two design commitments make this honest rather than motivational:
 *
 *   1. WE SIMULATE THE ACTUAL BLUEPRINT. Not an average of practice scores — the
 *      real section structure, the real item counts, the real negative marking.
 *      A learner strong in mathematics and weak in social studies has a very
 *      different distribution from one with the same practice average spread
 *      evenly, and only a blueprint-faithful simulation captures that.
 *
 *   2. WE DECAY TO THE EXAM DATE. The prediction is not "what do you know now"
 *      but "what will you be able to retrieve on the morning of the exam", which
 *      accounts for forgetting between today and then. Every competitor reports
 *      the former. It is systematically optimistic, and learners find out on the
 *      day.
 *
 * We report a distribution (p10/p50/p90), never a point estimate. A learner told
 * "you will score 148" and who scores 131 has been lied to. One told "most likely
 * 148, but anywhere from 129 to 166" has been informed.
 */

import { clamp, fractionAbove, percentile } from '../math/stats.js';
import { Rng } from '../math/random.js';
import { retrievability } from '../memory/fsrs.js';
import type { ExamBlueprint, MasteryState, ProgramConcept, UUID } from '../types.js';

export interface PredictionInput {
  readonly blueprint: ExamBlueprint;
  readonly mastery: ReadonlyMap<UUID, MasteryState>;
  /** Concepts in scope, keyed by id, carrying subject and exam frequency. */
  readonly programConcepts: ReadonlyMap<UUID, ProgramConcept>;
  readonly daysToExam: number;
  /** Historical admission cutoff on the same scale as the blueprint's scoring. */
  readonly historicalCutoff: number | null;
  readonly now: Date;
  readonly runs?: number;
  readonly seed?: string;
}

export interface ConceptGain {
  readonly conceptId: UUID;
  readonly subject: string;
  /** Expected points added by bringing this concept to full mastery. */
  readonly pointGain: number;
  readonly currentMastery: number;
}

export interface PredictionResult {
  readonly p10: number;
  readonly p50: number;
  readonly p90: number;
  readonly mean: number;
  readonly maxScore: number;
  /** P(score exceeds the historical cutoff). Null when no cutoff is known. */
  readonly admissionProbability: number | null;
  /** Concepts ranked by marginal points available. The "what to do next" list. */
  readonly topGains: readonly ConceptGain[];
  /** How many distinct concepts had no mastery evidence at all. */
  readonly unmeasuredConcepts: number;
  /**
   * Fraction of the blueprint backed by real evidence. Below ~0.6 the prediction
   * is mostly prior and the UI must say so rather than showing a confident number.
   */
  readonly coverage: number;
}

const DEFAULT_RUNS = 2000;

/** Probability of a correct answer by pure guessing, given the option count. */
function guessProbability(blueprint: ExamBlueprint): number {
  return blueprint.optionsPerItem > 0 ? 1 / blueprint.optionsPerItem : 0.2;
}

/**
 * P(correct on an item testing this concept, ON EXAM DAY).
 *
 * mastery × retrievability-at-exam is the probability of genuinely producing the
 * answer; the remainder falls back to guessing. This is the composition that
 * separates "knew it once" from "can produce it under time pressure in March".
 */
/**
 * Exam-condition slip rate.
 *
 * The probability that a learner who genuinely knows a concept still gets the
 * item wrong: misreading the stem, mis-shading the answer sheet, arithmetic slip
 * under time pressure, or simply running out of time. It is not a modelling
 * nicety — omitting it makes the forecast systematically optimistic for exactly
 * the strong, well-prepared learners who are most confident in the number, and
 * they discover the error on exam day.
 *
 * 6% is consistent with the slip parameters recovered from large-scale
 * knowledge-tracing datasets, and with the BKT slip floor used elsewhere in this
 * engine. It is applied as a ceiling on P(correct) rather than a subtraction, so
 * it cannot push a probability below the guessing floor.
 */
export const EXAM_SLIP_RATE = 0.06;

/**
 * Minimum observations before a concept counts toward evidence coverage.
 *
 * Counting a concept as "measured" after a single response is how a coverage
 * gate becomes decorative. With 200 concepts and 100 random responses, roughly
 * 87% of concepts get touched at least once — so a naive count reports 87%
 * coverage on a body of evidence that supports essentially no reliable estimate,
 * and the forecast sails past the suppression threshold.
 *
 * Coverage must mean "we know this well enough to forecast on it", which is a
 * statement about the standard error, not about whether a row exists.
 */
export const MIN_EVIDENCE_FOR_COVERAGE = 3;
export const MAX_SE_FOR_COVERAGE = 0.25;

export function hasAdequateEvidence(state: MasteryState | undefined): boolean {
  if (!state) return false;
  return state.evidenceCount >= MIN_EVIDENCE_FOR_COVERAGE && state.masterySe <= MAX_SE_FOR_COVERAGE;
}

/**
 * Interval inflation for MODEL uncertainty.
 *
 * A prediction interval has to account for three separate things, and it is easy
 * to build one that silently covers only the first two:
 *
 *   1. Exam-day luck        — Bernoulli variation across items. The Monte Carlo
 *                             loop captures this natively.
 *   2. Parameter uncertainty — we are unsure of each concept's mastery. Captured
 *                             by drawing from the posterior each run.
 *   3. MODEL uncertainty     — Bayesian Knowledge Tracing is a simplification.
 *                             It assumes a binary latent state, a fixed learning
 *                             transition, and independence between concepts.
 *                             None of those is exactly true, so its posterior
 *                             standard error understates how wrong the estimate
 *                             can actually be.
 *
 * Simulation shows the third term dominates: residual error is almost entirely
 * systematic bias whose SIGN depends on the regime (BKT converges slowly early
 * and saturates late, so it underestimates a moderately-practised learner and
 * overestimates a heavily-practised one). Since we cannot know which regime a
 * given learner is in, the honest representation is a wider interval.
 *
 * This is a conformal-style adjustment: widen the nominal interval until
 * empirical coverage matches what the interval claims.
 *
 * ⚠️ THIS CONSTANT IS CALIBRATED AGAINST SIMULATION, NOT AGAINST REALITY.
 * It MUST be re-derived from observed exam outcomes as soon as the first cohort
 * sits a real exam. Until then the interval is honest about the model we have,
 * not about the world — and the difference is the single most important
 * limitation of the forecast.
 */
export const MODEL_UNCERTAINTY_INFLATION = 2.2;

export function probabilityCorrectAtExam(
  state: MasteryState | undefined,
  daysToExam: number,
  now: Date,
  guessP: number,
): number {
  if (!state || state.evidenceCount === 0) {
    // No evidence: the honest prior is "guessing, plus a little". Assuming
    // competence on unmeasured material is how forecasts become fiction.
    return guessP + 0.05;
  }

  let rAtExam = 1;
  if (state.stability > 0 && state.lastReviewAt !== null) {
    const elapsedNow = (now.getTime() - state.lastReviewAt.getTime()) / 86_400_000;
    rAtExam = retrievability(elapsedNow + Math.max(0, daysToExam), state.stability);
  } else if (state.stability <= 0) {
    rAtExam = 0.5; // measured but never consolidated
  }

  // Knowing it is necessary but not sufficient: the learner must also execute
  // under exam conditions.
  const knows = state.mastery * rAtExam * (1 - EXAM_SLIP_RATE);
  return knows + (1 - knows) * guessP;
}

export function predictExamOutcome(input: PredictionInput): PredictionResult {
  const { blueprint, mastery, programConcepts, daysToExam, now } = input;
  const runs = input.runs ?? DEFAULT_RUNS;
  if (runs <= 0) throw new RangeError('runs must be positive');

  const guessP = guessProbability(blueprint);
  const rng = new Rng(hashOf(input.seed ?? 'prediction'));

  // Index concepts by subject, weighted by how often they appear on the real exam.
  const bySubject = new Map<string, { ids: UUID[]; weights: number[] }>();
  for (const [id, pc] of programConcepts) {
    let bucket = bySubject.get(pc.subject);
    if (!bucket) {
      bucket = { ids: [], weights: [] };
      bySubject.set(pc.subject, bucket);
    }
    bucket.ids.push(id);
    // Frequency zero would make a concept unreachable; floor it so newly mapped
    // concepts still appear rather than silently vanishing from the forecast.
    bucket.weights.push(Math.max(pc.examFrequency, 0.01));
  }

  // Count concepts with evidence too thin to support an estimate. See
  // `hasAdequateEvidence` for why "touched once" is not coverage.
  let unmeasured = 0;
  const conceptIds: UUID[] = [];
  for (const id of programConcepts.keys()) {
    conceptIds.push(id);
    if (!hasAdequateEvidence(mastery.get(id))) unmeasured++;
  }

  // Per-run sampled mastery, reused across the run's items for a given concept.
  const sampledMastery = new Map<UUID, number>();
  const pCorrect = new Map<UUID, number>();

  const scores = new Float64Array(runs);
  for (let run = 0; run < runs; run++) {
    // ── Propagate ESTIMATION uncertainty, not just exam-day luck. ──
    //
    // Each run draws a plausible value for every concept's mastery from its
    // posterior, then simulates an exam under that draw. Without this the
    // interval reflects only Bernoulli sampling noise across items, which for a
    // 200-item exam is roughly ±170 points — far narrower than our actual
    // uncertainty about a thinly-measured learner.
    //
    // A band that omits estimation uncertainty is confidently wrong, and it is
    // wrong in the most damaging direction: it tells a learner we are sure when
    // we are not. The draw is per-concept-per-run rather than per-item because
    // if we have misjudged a concept we have misjudged every item on it, and
    // treating those errors as independent would cancel them out.
    sampledMastery.clear();
    pCorrect.clear();

    for (const id of conceptIds) {
      const state = mastery.get(id);
      if (!state || !hasAdequateEvidence(state)) {
        pCorrect.set(id, probabilityCorrectAtExam(undefined, daysToExam, now, guessP));
        continue;
      }
      const drawn = clamp(state.mastery + rng.nextGaussian() * state.masterySe, 0, 1);
      sampledMastery.set(id, drawn);
      pCorrect.set(
        id,
        probabilityCorrectAtExam({ ...state, mastery: drawn }, daysToExam, now, guessP),
      );
    }

    let total = 0;
    for (const section of blueprint.sections) {
      const bucket = bySubject.get(section.subject);
      for (let i = 0; i < section.items; i++) {
        if (!bucket || bucket.ids.length === 0) {
          // Subject present on the exam but not yet mapped to concepts. Treat as
          // pure guessing rather than skipping, which would flatter the learner.
          total += rng.next() < guessP ? blueprint.scoring.correct : blueprint.scoring.wrong;
          continue;
        }
        const idx = rng.weightedIndex(bucket.weights);
        const conceptId = bucket.ids[idx]!;
        const p = pCorrect.get(conceptId) ?? guessP;
        total += rng.next() < p ? blueprint.scoring.correct : blueprint.scoring.wrong;
      }
    }
    scores[run] = total;
  }

  const arr = Array.from(scores);
  const maxScore = blueprint.totalItems * blueprint.scoring.correct;

  // Widen the interval around the median to represent model uncertainty. The
  // median is left untouched: inflation expresses how unsure we are, not a
  // different best guess.
  const median = percentile(arr, 50);
  const minScore = blueprint.totalItems * blueprint.scoring.wrong;
  const inflate = (q: number): number =>
    clamp(median + (q - median) * MODEL_UNCERTAINTY_INFLATION, minScore, maxScore);

  return {
    p10: round1(inflate(percentile(arr, 10))),
    p50: round1(median),
    p90: round1(inflate(percentile(arr, 90))),
    mean: round1(arr.reduce((a, b) => a + b, 0) / arr.length),
    maxScore,
    admissionProbability:
      input.historicalCutoff === null ? null : round3(fractionAbove(arr, input.historicalCutoff)),
    topGains: computeTopGains(input, guessP),
    unmeasuredConcepts: unmeasured,
    coverage: programConcepts.size === 0 ? 0 : round3(1 - unmeasured / programConcepts.size),
  };
}

/**
 * Marginal value of each concept.
 *
 * Answers "where do my next 40 minutes buy the most points?" — which is a
 * fundamentally different question from "what am I worst at". A learner may be
 * terrible at a topic worth two points and mediocre at one worth thirty; the
 * gradebook says fix the first, the arithmetic says fix the second.
 */
function computeTopGains(input: PredictionInput, guessP: number): readonly ConceptGain[] {
  const gains: ConceptGain[] = [];

  for (const [conceptId, pc] of input.programConcepts) {
    const state = input.mastery.get(conceptId);
    const current = probabilityCorrectAtExam(state, input.daysToExam, input.now, guessP);

    // Ceiling: full mastery, freshly reviewed, still subject to slips.
    const ceiling = 0.97;
    const deltaP = Math.max(0, ceiling - current);

    const pointsPerItem = input.blueprint.scoring.correct - input.blueprint.scoring.wrong;
    const pointGain = deltaP * pc.examFrequency * pointsPerItem;
    if (pointGain <= 0.01) continue;

    gains.push({
      conceptId,
      subject: pc.subject,
      pointGain: round1(pointGain),
      currentMastery: round3(state?.mastery ?? 0),
    });
  }

  gains.sort((a, b) => b.pointGain - a.pointGain);
  return gains.slice(0, 10);
}

/**
 * Counterfactual: what the score becomes if the learner completes their plan.
 *
 * Shown side by side with the current prediction, this is the most motivating
 * pair of numbers in the product — it converts a discouraging present into a
 * quantified, reachable future. We model plan completion as closing a realistic
 * fraction of the mastery gap on the highest-yield concepts, NOT as perfection,
 * because promising perfection sets the learner up to feel cheated.
 */
export function predictWithCompletedPlan(
  input: PredictionInput,
  options: {
    /** Concepts the plan will actually cover between now and the exam. */
    plannedConceptIds: ReadonlySet<UUID>;
    /** Fraction of the remaining mastery gap the plan is expected to close. */
    gapClosureRate?: number;
  },
): PredictionResult {
  const closure = options.gapClosureRate ?? 0.7;
  if (closure < 0 || closure > 1) throw new RangeError('gapClosureRate must be in [0,1]');

  const projected = new Map<UUID, MasteryState>();
  for (const [id, state] of input.mastery) projected.set(id, state);

  for (const conceptId of options.plannedConceptIds) {
    const existing = input.mastery.get(conceptId);
    const currentMastery = existing?.mastery ?? 0;
    const projectedMastery = currentMastery + (1 - currentMastery) * closure;

    // A concept studied under the plan is also, by construction, recently
    // reviewed — so its stability rises and it will still be retrievable on the
    // day. Stability of ~1.6× days-to-exam keeps exam-day retrievability high.
    const projectedStability = Math.max(
      existing?.stability ?? 0,
      Math.max(input.daysToExam, 1) * 1.6,
    );

    projected.set(conceptId, {
      ...(existing ?? {
        conceptId,
        masterySe: 0.2,
        difficulty: 5,
        reps: 0,
        lapses: 0,
        verifiedCount: 0,
      }),
      conceptId,
      mastery: projectedMastery,
      masterySe: existing?.masterySe ?? 0.2,
      stability: projectedStability,
      difficulty: existing?.difficulty ?? 5,
      reps: (existing?.reps ?? 0) + 3,
      lapses: existing?.lapses ?? 0,
      lastReviewAt: input.now,
      dueAt: null,
      evidenceCount: (existing?.evidenceCount ?? 0) + 8,
      verifiedCount: existing?.verifiedCount ?? 0,
    });
  }

  return predictExamOutcome({ ...input, mastery: projected, seed: `${input.seed ?? ''}:planned` });
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
function hashOf(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
