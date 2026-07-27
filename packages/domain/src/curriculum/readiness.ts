/**
 * Prerequisite readiness and the learning frontier.
 *
 * The scheduler must never hand a learner a concept whose foundations are not in
 * place. This is not pedantry — it is the difference between a system that
 * teaches and one that demoralises. Assessing quadratic equations on someone who
 * cannot factorise produces a wrong answer that teaches nothing, costs a minute,
 * and tells the learner they are bad at mathematics.
 *
 * It is also where most adaptive-learning products quietly fail: they model
 * mastery per topic but sequence content by a hand-authored linear ordering, so
 * the moment a learner deviates from the intended path the model and the
 * sequence disagree.
 */

import { clamp } from '../math/stats.js';
import type { MasteryState, UUID } from '../types.js';
import type { ConceptGraph } from './graph.js';

/** Below this mastery, a prerequisite is considered unmet. */
export const PREREQUISITE_THRESHOLD = 0.65;

export interface ReadinessResult {
  readonly conceptId: UUID;
  readonly ready: boolean;
  /** 0..1 — how well the foundations are in place, weighted by edge strength. */
  readonly readiness: number;
  /** Unmet prerequisites, weakest first. What the UI shows as "start here". */
  readonly blockedBy: readonly BlockingPrerequisite[];
}

export interface BlockingPrerequisite {
  readonly conceptId: UUID;
  readonly mastery: number;
  readonly strength: number;
  readonly gap: number;
}

/**
 * Assess whether a learner is ready for a concept.
 *
 * Edge `strength` is learned from observed mastery correlation, not authored, so
 * a weak prerequisite link (someone CAN learn integration without being fluent
 * at trigonometric identities, just less comfortably) does not hard-block, while
 * a strong one does.
 */
export function assessReadiness(
  conceptId: UUID,
  graph: ConceptGraph,
  mastery: ReadonlyMap<UUID, MasteryState>,
  threshold: number = PREREQUISITE_THRESHOLD,
): ReadinessResult {
  const prereqs = graph.prerequisites(conceptId);
  if (prereqs.length === 0) {
    return { conceptId, ready: true, readiness: 1, blockedBy: [] };
  }

  const blocking: BlockingPrerequisite[] = [];
  let weightedSum = 0;
  let totalWeight = 0;

  for (const edge of prereqs) {
    const state = mastery.get(edge.from);
    const m = state?.mastery ?? 0;
    const strength = clamp(edge.strength, 0, 1);

    weightedSum += m * strength;
    totalWeight += strength;

    // Only strong links block. A weak link degrades readiness without gating.
    if (m < threshold && strength >= 0.5) {
      blocking.push({
        conceptId: edge.from,
        mastery: m,
        strength,
        gap: threshold - m,
      });
    }
  }

  const readiness = totalWeight > 0 ? weightedSum / totalWeight : 1;

  // Widest gap first — fixing that unblocks the most.
  blocking.sort((a, b) => b.gap * b.strength - a.gap * a.strength);

  return {
    conceptId,
    ready: blocking.length === 0,
    readiness: clamp(readiness, 0, 1),
    blockedBy: blocking,
  };
}

export interface FrontierConcept {
  readonly conceptId: UUID;
  readonly mastery: number;
  readonly readiness: number;
  /** How many concepts this one unlocks. Drives ordering. */
  readonly unlocks: number;
}

/**
 * The learning frontier: concepts a learner is ready for but has not yet
 * mastered. This is the entire universe of things it is sensible to work on
 * right now, and it is what "what should I study?" actually means.
 */
export function learningFrontier(
  scope: ReadonlySet<UUID>,
  graph: ConceptGraph,
  mastery: ReadonlyMap<UUID, MasteryState>,
  masteryThreshold = 0.9,
): readonly FrontierConcept[] {
  const frontier: FrontierConcept[] = [];

  for (const conceptId of scope) {
    const state = mastery.get(conceptId);
    const m = state?.mastery ?? 0;
    if (m >= masteryThreshold) continue;

    const readiness = assessReadiness(conceptId, graph, mastery);
    if (!readiness.ready) continue;

    frontier.push({
      conceptId,
      mastery: m,
      readiness: readiness.readiness,
      unlocks: graph.dependentCount(conceptId),
    });
  }

  // Unlock the most, and among equals prefer what is closest to done.
  frontier.sort((a, b) => b.unlocks - a.unlocks || b.mastery - a.mastery);
  return frontier;
}

/**
 * The shortest path of concepts a learner must master to reach a target.
 *
 * This is "how do I get from where I am to being able to do X", and it is the
 * query that makes a multi-year degree navigable. A learner starting a medical
 * degree can ask what stands between them and pharmacokinetics and receive an
 * ordered, personalised, evidence-grounded answer rather than a course catalogue.
 */
export function pathToConcept(
  target: UUID,
  graph: ConceptGraph,
  mastery: ReadonlyMap<UUID, MasteryState>,
  masteryThreshold = 0.85,
): readonly UUID[] {
  const needed = new Set<UUID>();

  const walk = (id: UUID): void => {
    if (needed.has(id)) return;
    const m = mastery.get(id)?.mastery ?? 0;
    if (m >= masteryThreshold && id !== target) return;
    needed.add(id);
    for (const edge of graph.prerequisites(id)) walk(edge.from);
  };
  walk(target);

  return graph.topologicalOrder(needed);
}

/**
 * Detect foundations that have rotted beneath a learner.
 *
 * A learner can show high mastery on advanced material while a prerequisite has
 * decayed below threshold — they are running on compiled procedure without the
 * underlying understanding. It is invisible to every gradebook in the world,
 * it is extremely common, and it is exactly what causes a student to hit a wall
 * two years into a degree.
 */
export function detectFoundationDecay(
  scope: ReadonlySet<UUID>,
  graph: ConceptGraph,
  mastery: ReadonlyMap<UUID, MasteryState>,
  now: Date,
): readonly { conceptId: UUID; retrievability: number; dependentsAtRisk: number }[] {
  const findings: { conceptId: UUID; retrievability: number; dependentsAtRisk: number }[] = [];

  for (const conceptId of scope) {
    const state = mastery.get(conceptId);
    if (!state || state.mastery < 0.7 || state.lastReviewAt === null) continue;

    const dependents = graph.dependents(conceptId);
    if (dependents.length === 0) continue;

    const elapsedDays = (now.getTime() - state.lastReviewAt.getTime()) / 86_400_000;
    const r = state.stability > 0 ? (1 + ((19 / 81) * elapsedDays) / state.stability) ** -0.5 : 0;

    if (r >= 0.7) continue;

    // Count dependents the learner has actually engaged with — those are the
    // ones currently resting on a rotting foundation.
    let atRisk = 0;
    for (const e of dependents) {
      const dep = mastery.get(e.to);
      if (dep && dep.mastery > 0.5) atRisk++;
    }
    if (atRisk === 0) continue;

    findings.push({ conceptId, retrievability: r, dependentsAtRisk: atRisk });
  }

  findings.sort(
    (a, b) => b.dependentsAtRisk - a.dependentsAtRisk || a.retrievability - b.retrievability,
  );
  return findings;
}
