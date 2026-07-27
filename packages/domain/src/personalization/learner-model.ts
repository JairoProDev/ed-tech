/**
 * The learner model — personalisation grounded in measurement.
 *
 * ⚠️ WHAT THIS MODULE REFUSES TO DO
 *
 * It does not, and will not, route content by "learning style". The meshing
 * hypothesis — that learners do better when instruction matches their preferred
 * modality — is a neuromyth. A 2024 meta-analysis restricted to studies with
 * reliable style classification, random assignment to matched vs mismatched
 * instruction, and outcome measurement (21 studies, 101 effect sizes) found
 * effects very low and non-significant.
 *
 * We never ask a learner whether they are a "visual learner", and
 * `assertNotStyleBased` exists so that a future contributor who tries to add it
 * gets an error rather than a merge.
 *
 * WHAT WE DO INSTEAD, WHICH IS LEGITIMATE
 *
 * Personalise on things that are MEASURED and that have evidence behind them:
 *
 *   1. PRIOR KNOWLEDGE — the strongest moderator in instructional design. It
 *      drives the expertise reversal effect, and we already estimate it per
 *      concept with a standard error. (`pedagogy/scaffolding`)
 *
 *   2. CAUSAL EFFECTIVENESS — from randomised assignment we know which
 *      explanation actually produced mastery gain for learners in a given
 *      prior-mastery stratum. That is an empirical claim about an explanation,
 *      not a metaphysical claim about a person.
 *
 *   3. OBSERVED BEHAVIOUR — pace, session length, time of day, abandonment
 *      points. Facts about what this learner does, not a theory about who they
 *      are.
 *
 *   4. CALIBRATION — how well their confidence tracks their accuracy, which
 *      determines how much to trust their own study choices.
 *
 * The distinction that makes all of this honest: we personalise on what a
 * learner has DONE, never on what they believe about themselves.
 */

import { clamp, mean } from '../math/stats.js';
import type { MasteryState, UUID } from '../types.js';

/**
 * Format preference, recorded but used only in a very specific way.
 *
 * We do record which formats a learner CHOOSES, because choice supports
 * autonomy and autonomy is one of the two needs where the evidence says we can
 * actually move the needle. What we never do is claim that honouring the
 * preference improves learning outcomes — it improves the experience of
 * exercising choice, which is a different and smaller claim we can defend.
 */
export type ContentFormat =
  | 'video'
  | 'text'
  | 'diagram'
  | 'worked_example'
  | 'interactive'
  | 'audio'
  | 'analogy'
  | 'mnemonic';

export interface FormatEvidence {
  readonly format: ContentFormat;
  /** Times this learner CHOSE this format when alternatives were offered. */
  readonly timesChosen: number;
  readonly timesOffered: number;
  /**
   * Mean mastery gain observed after this learner consumed this format.
   * OBSERVATIONAL and therefore confounded — they chose it, so this cannot
   * support a causal claim. Used only to break ties, never to override the
   * randomised estimate.
   */
  readonly observedMasteryGain: number | null;
  readonly sampleSize: number;
}

export interface LearnerModel {
  readonly userId: UUID;

  /** Mean seconds per item, measured. Drives session sizing. */
  readonly secondsPerItem: number;
  /** Items answered before accuracy or engagement degrades. */
  readonly sustainableSessionLength: number;
  /** UTC hours where this learner performs measurably better. */
  readonly productiveHours: readonly number[];

  /** Confidence minus accuracy. Positive means overconfident. */
  readonly calibrationBias: number;
  /** How much to trust learner-directed study choices, 0..1. */
  readonly selfDirectionTrust: number;

  /** Declared format preferences. Used for autonomy, not for routing efficacy. */
  readonly formatPreferences: readonly FormatEvidence[];

  /** Rate of mastery gain per item, relative to the population. 1.0 is typical. */
  readonly learningRate: number;

  /** Consecutive-failure count at which this learner tends to abandon. */
  readonly frustrationTolerance: number;

  readonly observationCount: number;
}

export interface BehaviourObservations {
  readonly userId: UUID;
  readonly sessions: readonly {
    startedAtHourUtc: number;
    itemsAnswered: number;
    accuracy: number;
    durationMs: number;
    abandoned: boolean;
    /** Consecutive failures immediately before abandonment, if abandoned. */
    failuresBeforeAbandon: number | null;
  }[];
  readonly meanItemTimeMs: number;
  readonly calibrationBias: number;
  readonly formatEvidence: readonly FormatEvidence[];
  /** Mean mastery gain per item, and the population mean for comparison. */
  readonly masteryGainPerItem: number;
  readonly populationMasteryGainPerItem: number;
}

/** Below this many sessions the model is mostly population priors. */
export const MIN_SESSIONS_FOR_MODEL = 5;

export function buildLearnerModel(obs: BehaviourObservations): LearnerModel {
  const sessions = obs.sessions;

  const secondsPerItem = obs.meanItemTimeMs > 0 ? clamp(obs.meanItemTimeMs / 1000, 5, 300) : 45;

  return {
    userId: obs.userId,
    secondsPerItem: round1(secondsPerItem),
    sustainableSessionLength: inferSustainableLength(sessions),
    productiveHours: inferProductiveHours(sessions),
    calibrationBias: round3(obs.calibrationBias),
    selfDirectionTrust: inferSelfDirectionTrust(obs.calibrationBias, sessions.length),
    formatPreferences: obs.formatEvidence,
    learningRate:
      obs.populationMasteryGainPerItem > 0
        ? round2(clamp(obs.masteryGainPerItem / obs.populationMasteryGainPerItem, 0.2, 5))
        : 1,
    frustrationTolerance: inferFrustrationTolerance(sessions),
    observationCount: sessions.length,
  };
}

/**
 * How long this learner can work before quality degrades.
 *
 * Measured from where accuracy actually declines within their own sessions,
 * not from a global "25 minutes" rule. Attention span varies enormously and a
 * fixed default is wrong for nearly everyone.
 */
function inferSustainableLength(sessions: BehaviourObservations['sessions']): number {
  if (sessions.length < MIN_SESSIONS_FOR_MODEL) return 20;

  const completed = sessions.filter((s) => !s.abandoned && s.itemsAnswered >= 5);
  if (completed.length === 0) return 15;

  // Sessions where accuracy held up: take a high percentile of their length so
  // we are ambitious without overreaching.
  const good = completed.filter((s) => s.accuracy >= 0.6).map((s) => s.itemsAnswered);
  if (good.length === 0) return 12;

  good.sort((a, b) => a - b);
  const p75 = good[Math.floor(good.length * 0.75)] ?? good[good.length - 1]!;
  return clamp(Math.round(p75), 5, 120);
}

/**
 * Hours where this learner measurably performs better.
 *
 * Not chronotype theory — just the observed fact that this person's accuracy is
 * higher at some hours than others. Used to schedule the hardest material where
 * they are actually sharpest.
 */
function inferProductiveHours(sessions: BehaviourObservations['sessions']): readonly number[] {
  if (sessions.length < 10) return [];

  const byHour = new Map<number, number[]>();
  for (const s of sessions) {
    if (s.itemsAnswered < 3) continue;
    const list = byHour.get(s.startedAtHourUtc) ?? [];
    list.push(s.accuracy);
    byHour.set(s.startedAtHourUtc, list);
  }

  const all = sessions.filter((s) => s.itemsAnswered >= 3).map((s) => s.accuracy);
  if (all.length === 0) return [];
  const overall = mean(all);

  const productive: number[] = [];
  for (const [hour, accuracies] of byHour) {
    // At least three sessions in that hour, and meaningfully above their own average.
    if (accuracies.length >= 3 && mean(accuracies) > overall + 0.05) {
      productive.push(hour);
    }
  }
  return productive.sort((a, b) => a - b);
}

/**
 * How much to trust this learner's own study choices.
 *
 * Autonomy is valuable and we want to grant as much as possible. But a badly
 * calibrated learner who directs their own study will systematically avoid what
 * they most need — that is what overconfidence DOES. So trust scales with
 * calibration, and we make the scaffolding visible rather than silently
 * overriding them.
 */
function inferSelfDirectionTrust(calibrationBias: number, sessionCount: number): number {
  if (sessionCount < MIN_SESSIONS_FOR_MODEL) return 0.5;
  // Overconfidence costs trust faster than underconfidence, because its
  // consequence (skipping needed material) is worse than its opposite.
  const penalty = calibrationBias > 0 ? calibrationBias * 2 : Math.abs(calibrationBias);
  return round2(clamp(1 - penalty, 0.2, 1));
}

function inferFrustrationTolerance(sessions: BehaviourObservations['sessions']): number {
  const abandoned = sessions
    .filter((s) => s.abandoned && s.failuresBeforeAbandon !== null)
    .map((s) => s.failuresBeforeAbandon!);

  if (abandoned.length < 3) return 4;
  return clamp(Math.round(mean(abandoned)), 2, 10);
}

// ─────────────────────────────────────────────────────────────────────────────
// The guard
// ─────────────────────────────────────────────────────────────────────────────

const FORBIDDEN_STYLE_TERMS = [
  'visual learner',
  'auditory learner',
  'kinaesthetic learner',
  'kinesthetic learner',
  'vark',
  'learning style',
  'learning styles',
  'estilo de aprendizaje',
  'aprendiz visual',
];

export class LearningStyleError extends Error {
  constructor(term: string) {
    super(
      `personalisation attempted to use '${term}'. Learning-styles matching is a neuromyth: ` +
        'a 2024 meta-analysis of studies with reliable classification and random assignment ' +
        'found no replicable benefit. Personalise on measured prior knowledge, measured causal ' +
        'effectiveness, or observed behaviour instead. See docs/learning-science/README.md.',
    );
    this.name = 'LearningStyleError';
  }
}

/**
 * Reject style-based personalisation at the boundary.
 *
 * This exists because the idea is intuitive, ubiquitous, and wrong. Someone will
 * eventually try to add it in good faith — a designer, a partner institution, a
 * well-meaning contributor. This makes that attempt fail loudly with the
 * evidence attached, rather than shipping.
 */
export function assertNotStyleBased(descriptor: string): void {
  const lower = descriptor.toLowerCase();
  for (const term of FORBIDDEN_STYLE_TERMS) {
    if (lower.includes(term)) throw new LearningStyleError(term);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Applying the model
// ─────────────────────────────────────────────────────────────────────────────

export interface SessionShape {
  readonly targetItems: number;
  readonly estimatedMinutes: number;
  /** True when the hardest material should be front-loaded. */
  readonly frontLoadDifficulty: boolean;
  /** Failures after which to intervene, from this learner's own tolerance. */
  readonly interventionThreshold: number;
  readonly rationale: string;
}

/**
 * Shape a session for this specific learner.
 *
 * Every parameter comes from something measured about them. A learner who
 * sustains 45 items gets a different session from one who degrades after 12, and
 * neither gets a designer's guess about what "a lesson" should be.
 */
export function shapeSession(
  model: LearnerModel,
  params: {
    availableMinutes: number;
    currentHourUtc: number;
    dueConceptCount: number;
  },
): SessionShape {
  const byTime = Math.floor((params.availableMinutes * 60) / model.secondsPerItem);
  const targetItems = clamp(
    Math.min(byTime, model.sustainableSessionLength),
    3,
    model.sustainableSessionLength,
  );

  const isProductiveHour =
    model.productiveHours.length > 0 && model.productiveHours.includes(params.currentHourUtc);

  const reasons: string[] = [];
  if (byTime < model.sustainableSessionLength) {
    reasons.push(
      `${params.availableMinutes} minutes at your measured pace of ${model.secondsPerItem}s per item`,
    );
  } else {
    reasons.push(`your accuracy typically holds for about ${model.sustainableSessionLength} items`);
  }
  if (isProductiveHour) {
    reasons.push('you score better at this hour, so the harder material is scheduled first');
  }

  return {
    targetItems,
    estimatedMinutes: Math.round((targetItems * model.secondsPerItem) / 60),
    frontLoadDifficulty: isProductiveHour,
    interventionThreshold: Math.max(2, model.frustrationTolerance - 1),
    rationale: reasons.join('; '),
  };
}

/**
 * Rank explanations for a learner.
 *
 * Priority order, and the order is the whole point:
 *
 *   1. CAUSAL effect within the learner's prior-mastery stratum, from randomised
 *      assignment. This is the only input that supports a claim about what
 *      works.
 *   2. Declared preference, as a tie-break. Honours autonomy without pretending
 *      preference predicts outcome.
 *   3. Observational gain, last and lowest. Confounded by self-selection, so it
 *      only separates options the first two could not.
 *
 * Note what is absent: any notion of modality matching.
 */
export interface RankableExplanation {
  readonly id: UUID;
  readonly format: ContentFormat;
  /** Causal effect for this learner's stratum, from the randomised arm. */
  readonly stratumValueAdded: number | null;
  readonly stratumValueAddedSe: number | null;
  readonly stratumSampleSize: number;
}

export function rankExplanationsForLearner(
  candidates: readonly RankableExplanation[],
  model: LearnerModel,
): readonly RankableExplanation[] {
  const preferenceByFormat = new Map<ContentFormat, number>();
  for (const evidence of model.formatPreferences) {
    if (evidence.timesOffered < 3) continue;
    preferenceByFormat.set(evidence.format, evidence.timesChosen / evidence.timesOffered);
  }

  return [...candidates].sort((a, b) => {
    // 1. Causal, on the conservative bound.
    const causalA = conservativeEffect(a);
    const causalB = conservativeEffect(b);
    if (Math.abs(causalA - causalB) > 0.01) return causalB - causalA;

    // 2. Declared preference.
    const prefA = preferenceByFormat.get(a.format) ?? 0.5;
    const prefB = preferenceByFormat.get(b.format) ?? 0.5;
    if (Math.abs(prefA - prefB) > 0.05) return prefB - prefA;

    // 3. Deterministic tie-break so ordering is stable across requests.
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

function conservativeEffect(e: RankableExplanation): number {
  if (e.stratumValueAdded === null || e.stratumSampleSize < 30) return 0.02;
  return e.stratumValueAdded - (e.stratumValueAddedSe ?? 0);
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
