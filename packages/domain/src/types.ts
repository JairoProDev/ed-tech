/**
 * Core value objects for the Diveredu learning engine.
 *
 * Design rule: every type in this file is data, never behaviour. The engine is a
 * set of pure functions over these shapes, which is what makes it testable,
 * portable to the client for offline mode, and auditable by a regulator.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Branded scalars — prevent mixing up the many `number`s flying around.
// ─────────────────────────────────────────────────────────────────────────────

declare const brand: unique symbol;
type Brand<T, B> = T & { readonly [brand]: B };

/** Latent ability on the logit scale. Population prior is N(0, 1). */
export type Theta = Brand<number, 'Theta'>;
/** Probability in [0, 1]. */
export type Probability = Brand<number, 'Probability'>;
/** Days, may be fractional. */
export type Days = Brand<number, 'Days'>;

export const theta = (n: number): Theta => n as Theta;
export const probability = (n: number): Probability => {
  if (!Number.isFinite(n) || n < 0 || n > 1) {
    throw new RangeError(`probability must be a finite number in [0,1], received ${n}`);
  }
  return n as Probability;
};
export const days = (n: number): Days => n as Days;

export type UUID = string;

// ─────────────────────────────────────────────────────────────────────────────
// Psychometrics
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Item Response Theory 3-parameter logistic parameters.
 *
 * Every one of these is LEARNED from response data. None is ever hand-authored —
 * that is architectural rule #5 and it is enforced by `assertLearnedParameters`.
 */
export interface IrtParameters {
  /** Discrimination. How sharply the item separates those who know from those who don't. */
  readonly a: number;
  /** Difficulty. The theta at which P(correct) is halfway between c and 1. */
  readonly b: number;
  /** Pseudo-guessing. Lower asymptote — for a 5-option MCQ, ~0.20. */
  readonly c: number;
  /** Number of responses the estimate is based on. Drives our confidence in it. */
  readonly calibratedN: number;
}

/** Observed classical statistics, used for automated quality control. */
export interface ItemStatistics {
  /** Proportion of examinees answering correctly. */
  readonly pValue: number;
  /** Point-biserial correlation between item score and total score. */
  readonly pointBiserial: number;
  /** Mean response time in milliseconds. */
  readonly meanTimeMs: number;
  readonly responseCount: number;
}

export type ItemQualityVerdict = 'healthy' | 'monitor' | 'retire';

export interface ItemQualityReport {
  readonly verdict: ItemQualityVerdict;
  readonly reasons: readonly string[];
  /** True when the key is likely miscoded — the single most damaging content defect. */
  readonly suspectedMiskey: boolean;
}

// ─────────────────────────────────────────────────────────────────────────────
// Mastery & memory
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The (user, concept) state. This is the object every product surface reads from.
 *
 * The critical distinction, and the reason Diveredu exists:
 *   `mastery`        = did you ever demonstrably know this?
 *   `retrievability` = can you produce it RIGHT NOW?
 * Every credential in the world reports the first. None reports the second.
 */
export interface MasteryState {
  readonly conceptId: UUID;
  /** P(the learner has mastered the concept), 0..1. */
  readonly mastery: number;
  /** Standard error of the mastery estimate. High = we have not measured enough. */
  readonly masterySe: number;
  /** FSRS stability: days until retention decays to 90%. */
  readonly stability: number;
  /** FSRS per-learner item difficulty, 1..10. */
  readonly difficulty: number;
  readonly reps: number;
  readonly lapses: number;
  readonly lastReviewAt: Date | null;
  readonly dueAt: Date | null;
  /** Count of evidence records backing this state. */
  readonly evidenceCount: number;
  /** Of those, how many came from `verified` tier or higher. */
  readonly verifiedCount: number;
}

export const emptyMasteryState = (conceptId: UUID): MasteryState => ({
  conceptId,
  mastery: 0,
  masterySe: 0.5,
  stability: 0,
  difficulty: 5,
  reps: 0,
  lapses: 0,
  lastReviewAt: null,
  dueAt: null,
  evidenceCount: 0,
  verifiedCount: 0,
});

/**
 * FSRS review grades. We do not ask the learner to self-rate — self-rating is
 * noisy and gameable. We DERIVE the grade from observed behaviour
 * (correctness, hints consumed, time relative to the item's expected time).
 */
export enum Grade {
  Again = 1,
  Hard = 2,
  Good = 3,
  Easy = 4,
}

// ─────────────────────────────────────────────────────────────────────────────
// Evidence
// ─────────────────────────────────────────────────────────────────────────────

/**
 * How much this evidence is worth. Set at creation time, never retroactively —
 * architectural rule #3.
 */
export type IntegrityTier = 'practice' | 'verified' | 'proctored' | 'in_person';

/** Evidential weight multiplier by tier. Drives credential eligibility. */
export const TIER_WEIGHT: Readonly<Record<IntegrityTier, number>> = Object.freeze({
  practice: 0.4,
  verified: 0.75,
  proctored: 1.0,
  in_person: 1.0,
});

export const TIER_RANK: Readonly<Record<IntegrityTier, number>> = Object.freeze({
  practice: 0,
  verified: 1,
  proctored: 2,
  in_person: 3,
});

/** A single graded interaction. The atomic unit of the Evidence Ledger. */
export interface ResponseRecord {
  readonly itemId: UUID;
  readonly conceptId: UUID;
  readonly isCorrect: boolean;
  readonly timeMs: number;
  /** Learner-declared confidence 1..5, captured BEFORE answering. */
  readonly confidence: number | null;
  readonly hintsUsed: number;
  readonly tier: IntegrityTier;
  readonly explanationId: UUID | null;
  readonly assignmentArm: 'random' | 'chosen' | 'none';
  readonly createdAt: Date;
}

// ─────────────────────────────────────────────────────────────────────────────
// Curriculum
// ─────────────────────────────────────────────────────────────────────────────

export type ConceptEdgeType = 'prerequisite' | 'related' | 'refines';

export interface ConceptEdge {
  readonly from: UUID;
  readonly to: UUID;
  readonly type: ConceptEdgeType;
  /** Learned from observed mastery correlation, not authored. */
  readonly strength: number;
}

export interface ConceptNode {
  readonly id: UUID;
  readonly slug: string;
  readonly name: string;
  readonly domain: string;
  readonly difficultyEst: number | null;
  readonly medianTimeToMasteryMin: number | null;
}

/** A concept's role inside one specific curriculum. */
export interface ProgramConcept {
  readonly conceptId: UUID;
  readonly subject: string;
  readonly topic: string | null;
  /** Learned from historical exams: how often items on this concept appear. */
  readonly examFrequency: number;
  /** Points on the real assessment attributable to mastering this concept. */
  readonly expectedPoints: number;
}

/** The structure of the real, external assessment we are calibrating against. */
export interface ExamBlueprint {
  readonly totalItems: number;
  readonly durationMin: number;
  readonly optionsPerItem: number;
  readonly scoring: {
    readonly correct: number;
    readonly wrong: number;
    readonly blank: number;
  };
  readonly sections: readonly ExamSection[];
}

export interface ExamSection {
  readonly subject: string;
  readonly items: number;
  readonly conceptTags: readonly string[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Guards
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Architectural rule #5: no psychometric parameter is ever hand-written.
 * An item with zero calibration responses must fall back to priors, and callers
 * must not be able to smuggle in an "expert judgement" difficulty.
 */
export function assertLearnedParameters(p: IrtParameters, itemId: string): void {
  if (p.calibratedN < 0 || !Number.isInteger(p.calibratedN)) {
    throw new Error(`item ${itemId}: calibratedN must be a non-negative integer`);
  }
  if (p.calibratedN === 0 && (p.a !== DEFAULT_IRT_PRIOR.a || p.b !== DEFAULT_IRT_PRIOR.b)) {
    throw new Error(
      `item ${itemId}: uncalibrated items must use DEFAULT_IRT_PRIOR; ` +
        `hand-authored psychometric parameters are forbidden`,
    );
  }
}

/** Prior for an item with no response data yet. */
export const DEFAULT_IRT_PRIOR: IrtParameters = Object.freeze({
  a: 1.0,
  b: 0.0,
  c: 0.2,
  calibratedN: 0,
});

/**
 * Below this many responses an item's `a` and `c` are not identifiable; we hold
 * them at the prior and let Elo move `b` only.
 */
export const MIN_RESPONSES_FOR_FULL_CALIBRATION = 200;
