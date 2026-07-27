/**
 * Target retention policy — what the scheduler is actually optimising FOR.
 *
 * This is the most consequential product decision in the engine, and it is the
 * one every competitor gets wrong by not realising it is a decision at all.
 *
 *   Anki           optimises constant retention, forever, uniformly.
 *   Duolingo       optimises engagement (streaks, session count).
 *   Quizlet et al. optimise nothing; intervals are fixed constants.
 *
 * None of those match what a learner actually wants, which depends entirely on
 * WHY they are studying. Three genuinely different objectives:
 *
 *   EXAM_PEAK — an admission exam on a fixed date. The learner needs maximum
 *     recall on one specific morning. Retention before or after that morning has
 *     no value. Optimal policy: let low-yield material decay, drive high-yield
 *     material to near-perfect retention as the date approaches.
 *
 *   DURABLE — a medical degree, a professional licence, an engineering
 *     qualification. There is no single date; the learner must still know this
 *     in five years, in a clinic, under pressure. Optimal policy: uniformly high
 *     retention, longer intervals, accept slower short-term progress in exchange
 *     for stability that survives.
 *
 *   PROGRESSION — school. Material is cumulative and the "exam" is next year's
 *     coursework. Retention must be high enough that the next concept in the
 *     graph can be built on top of it, and no higher.
 *
 * Using EXAM_PEAK for a medical curriculum would produce doctors who peaked on
 * exam day and forgot pharmacology by residency. That is precisely the failure
 * mode of the education system we are trying to replace, and it would be
 * unforgivable to reproduce it in software.
 */

import { clamp } from '../math/stats.js';

export type RetentionObjective = 'exam_peak' | 'durable' | 'progression';

export interface RetentionContext {
  readonly objective: RetentionObjective;
  /** Days until the target date. Null for objectives without one. */
  readonly daysToTarget: number | null;
  /** Points this concept is worth on the target assessment. */
  readonly conceptExpectedPoints: number;
  /** Total points available on the target assessment. */
  readonly totalPoints: number;
  /**
   * How many downstream concepts depend on this one as a prerequisite.
   * A foundational concept must be retained even if it is worth few points
   * directly, because everything built on it collapses otherwise.
   */
  readonly dependentConceptCount?: number;
  /**
   * Marks a concept as safety-critical. In a medical curriculum, drug dosages
   * and contraindications are never allowed to decay regardless of exam weight.
   */
  readonly safetyCritical?: boolean;
}

export const RETENTION_BOUNDS = Object.freeze({
  min: 0.75,
  max: 0.98,
  /** Safety-critical material never drops below this, whatever the maths says. */
  safetyCriticalFloor: 0.95,
});

/**
 * Compute the target retention for one concept under one objective.
 * Returns a probability in [0.75, 0.98].
 */
export function targetRetention(ctx: RetentionContext): number {
  const base = baseRetentionFor(ctx);
  const curricular = curricularAdjustment(ctx);
  const structural = structuralAdjustment(ctx);

  let target = base + curricular + structural;

  if (ctx.safetyCritical) {
    target = Math.max(target, RETENTION_BOUNDS.safetyCriticalFloor);
  }

  return clamp(target, RETENTION_BOUNDS.min, RETENTION_BOUNDS.max);
}

function baseRetentionFor(ctx: RetentionContext): number {
  switch (ctx.objective) {
    case 'exam_peak': {
      // Urgency ramp. Close to the date we accept a much heavier review load,
      // because there is no "later" left to protect.
      const d = ctx.daysToTarget;
      if (d === null) return 0.9;
      if (d <= 0) return 0.97;
      if (d <= 7) return 0.97;
      if (d <= 30) return 0.94;
      if (d <= 90) return 0.9;
      return 0.85;
    }
    case 'durable': {
      // Deliberately flat and high. No cramming ramp: the whole point is that
      // there is no date to cram toward. This costs more review time up front
      // and buys knowledge that is still there years later.
      return 0.93;
    }
    case 'progression': {
      // High enough to support the next concept, low enough to leave time for
      // new material. Schoolchildren have a fixed daily budget and a curriculum
      // that keeps arriving whether they are ready or not.
      return 0.88;
    }
  }
}

/**
 * Weight by curricular value.
 *
 * A concept worth 8 of 200 points deserves more retention than one worth 1.
 * Neutral point is 2% of the total assessment; above that we push retention up,
 * below it we let material decay and spend the time elsewhere.
 *
 * Suppressed under `durable`, where "not on the exam" is not a reason to forget
 * how a beta-blocker works.
 */
function curricularAdjustment(ctx: RetentionContext): number {
  if (ctx.objective === 'durable') return 0;
  if (ctx.totalPoints <= 0) return 0;

  const weight = ctx.conceptExpectedPoints / ctx.totalPoints;
  const NEUTRAL_WEIGHT = 0.02;
  const SENSITIVITY = 0.06;

  // Ratio to neutral, capped so a single dominant concept cannot swamp the scale.
  const ratio = clamp(weight / NEUTRAL_WEIGHT, 0, 4);
  return SENSITIVITY * (ratio - 1);
}

/**
 * Weight by position in the concept graph.
 *
 * This has no analogue in any spaced-repetition system we are aware of, and it
 * is what makes the scheduler work for multi-year curricula rather than flashcard
 * decks. Forgetting a leaf concept costs you that concept. Forgetting a concept
 * with fourteen dependents silently corrupts everything downstream — the learner
 * keeps "passing" later material while the foundation rots.
 */
function structuralAdjustment(ctx: RetentionContext): number {
  const dependents = ctx.dependentConceptCount ?? 0;
  if (dependents <= 0) return 0;
  // Logarithmic: the 2nd dependent matters much more than the 20th.
  return clamp(0.015 * Math.log2(1 + dependents), 0, 0.05);
}

/**
 * Should this concept be actively maintained at all?
 *
 * Under EXAM_PEAK, once a concept is worth almost nothing on the target
 * assessment we stop spending the learner's minutes on it. Saying this out loud
 * is uncomfortable but it is the honest consequence of a fixed time budget: every
 * minute spent reviewing a 0.5-point concept is a minute stolen from an 11-point
 * gap. Under DURABLE we never abandon anything.
 */
export function shouldMaintain(ctx: RetentionContext): boolean {
  if (ctx.objective === 'durable') return true;
  if (ctx.safetyCritical) return true;
  if ((ctx.dependentConceptCount ?? 0) > 0) return true;
  if (ctx.totalPoints <= 0) return true;

  const weight = ctx.conceptExpectedPoints / ctx.totalPoints;
  return weight >= 0.0025; // below ~0.25% of the assessment, let it go
}

/**
 * Schedule a review so that retention peaks ON the target date rather than
 * decaying to the target threshold at some arbitrary time.
 *
 * Under EXAM_PEAK, when the next computed interval would land after the exam,
 * we pull the review back to just before it. A review scheduled for three days
 * after the exam is worth exactly nothing.
 */
export function adjustIntervalForTarget(
  intervalDays: number,
  daysToTarget: number | null,
  objective: RetentionObjective,
): number {
  if (objective !== 'exam_peak' || daysToTarget === null) return intervalDays;
  if (daysToTarget <= 0) return intervalDays;
  if (intervalDays <= daysToTarget) return intervalDays;

  // Land the final review in the last 15% of the remaining window (and always
  // at least one day out), so it is fresh without being the night before.
  return Math.max(1, Math.floor(daysToTarget * 0.85));
}
