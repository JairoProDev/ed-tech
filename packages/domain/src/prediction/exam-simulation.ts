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

import { fractionAbove, percentile } from '../math/stats.js';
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

  const knows = state.mastery * rAtExam;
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

  // Precompute per-concept exam-day success probability. The inner loop runs
  // millions of times, so nothing expensive belongs inside it.
  const pCorrect = new Map<UUID, number>();
  let unmeasured = 0;
  for (const id of programConcepts.keys()) {
    const state = mastery.get(id);
    if (!state || state.evidenceCount === 0) unmeasured++;
    pCorrect.set(id, probabilityCorrectAtExam(state, daysToExam, now, guessP));
  }

  const scores = new Float64Array(runs);
  for (let run = 0; run < runs; run++) {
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

  return {
    p10: round1(percentile(arr, 10)),
    p50: round1(percentile(arr, 50)),
    p90: round1(percentile(arr, 90)),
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
    const projectedStability = Math.max(existing?.stability ?? 0, Math.max(input.daysToExam, 1) * 1.6);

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
