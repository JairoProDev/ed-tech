/**
 * The living knowledge graph.
 *
 * A curriculum author's prerequisite graph is a hypothesis. It is written by
 * someone who already knows the subject, which makes them systematically bad at
 * predicting what a beginner needs first — the curse of expertise is not a
 * character flaw, it is what having a schema does to you.
 *
 * Learner data can test that hypothesis. Every day, millions of responses say
 * something about whether mastering A actually predicts success at B. This
 * module turns that into graph updates:
 *
 *   · EDGE STRENGTH is learned from observed mastery correlation, replacing the
 *     author's guess.
 *   · MISSING EDGES are discovered where a strong dependency exists in the data
 *     but nobody wrote it down.
 *   · SPURIOUS EDGES are flagged where an authored prerequisite has no
 *     predictive relationship, because false prerequisites make learners grind
 *     through material they did not need.
 *   · CONCEPTS THAT SHOULD SPLIT are detected from bimodal difficulty — a sign
 *     that one node is really two ideas wearing a trench coat.
 *
 * Every change is proposed with evidence and an effect size, applied gradually,
 * and logged reversibly. The graph is the shared substrate of every curriculum
 * on the platform; a bad automated edit would propagate into thousands of
 * learners' paths at once, so nothing here is allowed to be clever.
 */

import { clamp, mean, pearson, standardDeviation } from '../math/stats.js';
import type { ConceptEdge, UUID } from '../types.js';

/**
 * One learner's mastery of two concepts, plus the order they reached them.
 * The unit of evidence for edge learning.
 */
export interface MasteryPair {
  readonly userId: UUID;
  readonly masteryA: number;
  readonly masteryB: number;
  /** Days between reaching threshold on A and on B. Negative means B came first. */
  readonly orderingDays: number | null;
}

export type ProposalKind =
  | 'strengthen_edge'
  | 'weaken_edge'
  | 'add_edge'
  | 'remove_edge'
  | 'split_concept'
  | 'merge_concepts';

export interface GraphProposal {
  readonly kind: ProposalKind;
  readonly fromConcept: UUID | null;
  readonly toConcept: UUID | null;
  /** Proposed new strength, for edge proposals. */
  readonly newStrength: number | null;
  readonly currentStrength: number | null;
  /** Observed correlation or other statistic backing the proposal. */
  readonly evidence: number;
  readonly sampleSize: number;
  /** 0..1 — how confident we are. Drives how much of the change we apply. */
  readonly confidence: number;
  readonly rationale: string;
}

/** Minimum learners before any structural claim is made. */
export const MIN_LEARNERS_FOR_EDGE_CLAIM = 200;

/** Correlation above which an unwritten dependency is worth proposing. */
export const EDGE_DISCOVERY_THRESHOLD = 0.55;

/** Correlation below which an authored prerequisite looks spurious. */
export const EDGE_SPURIOUS_THRESHOLD = 0.15;

/**
 * Maximum fraction of the gap between current and proposed strength applied per
 * run. Graph edits ripple into every learner's path, so we move slowly enough
 * that a wrong inference is visible before it is entrenched.
 */
export const MAX_STRENGTH_STEP = 0.25;

/**
 * Learn the strength of a single prerequisite edge.
 *
 * The statistic is the correlation between mastery of A and mastery of B across
 * learners. A genuine prerequisite shows a specific asymmetric pattern: learners
 * who mastered A vary in B, but learners who did NOT master A almost never
 * master B. Symmetric correlation alone would also fire on two topics that
 * merely tend to be studied together, which is why the asymmetry check matters.
 */
export function learnEdgeStrength(
  edge: ConceptEdge,
  pairs: readonly MasteryPair[],
): GraphProposal | null {
  if (pairs.length < MIN_LEARNERS_FOR_EDGE_CLAIM) return null;

  const a = pairs.map((p) => p.masteryA);
  const b = pairs.map((p) => p.masteryB);
  const correlation = pearson(a, b);

  // ── Asymmetry test, part 1: does weak-A block B? ──
  const weakOnA = pairs.filter((p) => p.masteryA < 0.4);
  const masteredBAnyway =
    weakOnA.length > 0 ? weakOnA.filter((p) => p.masteryB > 0.7).length / weakOnA.length : 0;
  const blocksB = weakOnA.length < 20 || masteredBAnyway < 0.25;

  // ── Asymmetry test, part 2: is strong-A followed by VARIED B? ──
  //
  // Part 1 alone cannot tell a prerequisite from two concepts that are simply
  // the same thing, or that are always studied together — in both cases weak A
  // implies weak B and the correlation is high.
  //
  // The distinguishing signal is what happens at the top. A genuine
  // prerequisite produces an L-shaped scatter: nobody masters B without A, but
  // plenty of learners have mastered A and NOT YET reached B. If instead
  // everyone strong on A is also strong on B, the two concepts are moving as
  // one unit, which means they are duplicates or inseparable — not a gate.
  const strongOnA = pairs.filter((p) => p.masteryA > 0.7);
  const strongOnAWeakOnB =
    strongOnA.length > 0 ? strongOnA.filter((p) => p.masteryB < 0.5).length / strongOnA.length : 0;
  const hasIndependentVariation = strongOnA.length < 20 || strongOnAWeakOnB > 0.1;

  const asymmetryHolds = blocksB && hasIndependentVariation;
  const observed = asymmetryHolds ? clamp(correlation, 0, 1) : clamp(correlation * 0.4, 0, 1);
  const confidence = clamp(pairs.length / 1000, 0.1, 0.95);

  if (Math.abs(observed - edge.strength) < 0.08) return null;

  // Move partway toward the observation rather than jumping to it.
  const step = clamp(
    (observed - edge.strength) * MAX_STRENGTH_STEP * confidence,
    -MAX_STRENGTH_STEP,
    MAX_STRENGTH_STEP,
  );
  const newStrength = clamp(edge.strength + step, 0, 1);

  // A prerequisite this weak should be removed, not merely weakened — it is
  // making learners grind through material that does not gate anything.
  if (observed < EDGE_SPURIOUS_THRESHOLD && edge.strength > 0.3) {
    return {
      kind: 'remove_edge',
      fromConcept: edge.from,
      toConcept: edge.to,
      newStrength: 0,
      currentStrength: edge.strength,
      evidence: round3(correlation),
      sampleSize: pairs.length,
      confidence,
      rationale:
        `Mastery of the prerequisite correlates only ${correlation.toFixed(2)} with mastery of ` +
        `the dependent concept across ${pairs.length} learners, and ` +
        `${(masteredBAnyway * 100).toFixed(0)}% of learners weak on it mastered the dependent ` +
        'concept anyway. This gate is holding learners back from material they are ready for.',
    };
  }

  return {
    kind: newStrength > edge.strength ? 'strengthen_edge' : 'weaken_edge',
    fromConcept: edge.from,
    toConcept: edge.to,
    newStrength: round3(newStrength),
    currentStrength: edge.strength,
    evidence: round3(correlation),
    sampleSize: pairs.length,
    confidence,
    rationale:
      `Observed mastery correlation is ${correlation.toFixed(2)} across ${pairs.length} learners; ` +
      `authored strength was ${edge.strength.toFixed(2)}. ` +
      asymmetryNote(asymmetryHolds, blocksB, masteredBAnyway, strongOnAWeakOnB),
  };
}

function asymmetryNote(
  holds: boolean,
  blocksB: boolean,
  masteredBAnyway: number,
  strongOnAWeakOnB: number,
): string {
  if (holds) {
    return 'The dependency is asymmetric as a genuine prerequisite should be: learners weak on it rarely reach the dependent concept, while many who have it have not yet got there.';
  }
  if (!blocksB) {
    return (
      `However ${(masteredBAnyway * 100).toFixed(0)}% of learners weak on the prerequisite ` +
      'mastered the dependent concept anyway, so the correlation is discounted — this looks ' +
      'like co-study rather than dependency.'
    );
  }
  return (
    `However only ${(strongOnAWeakOnB * 100).toFixed(0)}% of learners strong on the prerequisite ` +
    'are still weak on the dependent concept. The two move as a single unit rather than one ' +
    'gating the other, which points to duplicate or inseparable concepts rather than a ' +
    'prerequisite — consider merging them instead.'
  );
}

/**
 * Discover prerequisites nobody wrote down.
 *
 * These are the most valuable proposals the system produces, because they are
 * exactly what a subject expert cannot see. An author who has known algebra for
 * twenty years genuinely cannot feel which sub-skill a beginner is missing —
 * the knowledge is compiled and the seams are invisible from the inside.
 */
export function discoverMissingEdges(
  candidatePairs: ReadonlyMap<string, { from: UUID; to: UUID; pairs: readonly MasteryPair[] }>,
  existingEdges: readonly ConceptEdge[],
): readonly GraphProposal[] {
  const existing = new Set(existingEdges.map((e) => `${e.from}->${e.to}`));
  const reverse = new Set(existingEdges.map((e) => `${e.to}->${e.from}`));

  const proposals: GraphProposal[] = [];

  for (const [key, candidate] of candidatePairs) {
    if (existing.has(key)) continue;
    // Never propose an edge whose reverse exists — that is a cycle, and a cycle
    // deadlocks the scheduler.
    if (reverse.has(key)) continue;
    if (candidate.pairs.length < MIN_LEARNERS_FOR_EDGE_CLAIM) continue;

    const a = candidate.pairs.map((p) => p.masteryA);
    const b = candidate.pairs.map((p) => p.masteryB);
    const correlation = pearson(a, b);
    if (correlation < EDGE_DISCOVERY_THRESHOLD) continue;

    const weakOnA = candidate.pairs.filter((p) => p.masteryA < 0.4);
    if (weakOnA.length < 20) continue;
    const masteredBAnyway = weakOnA.filter((p) => p.masteryB > 0.7).length / weakOnA.length;
    if (masteredBAnyway > 0.2) continue;

    // Temporal ordering: a real prerequisite is usually reached first.
    const ordered = candidate.pairs.filter((p) => p.orderingDays !== null);
    const meanOrdering = ordered.length > 0 ? mean(ordered.map((p) => p.orderingDays!)) : 0;
    if (ordered.length >= 50 && meanOrdering < 0) continue; // B usually comes first

    proposals.push({
      kind: 'add_edge',
      fromConcept: candidate.from,
      toConcept: candidate.to,
      newStrength: round3(clamp(correlation * 0.7, 0, 0.8)),
      currentStrength: null,
      evidence: round3(correlation),
      sampleSize: candidate.pairs.length,
      confidence: clamp(candidate.pairs.length / 1500, 0.1, 0.8),
      rationale:
        `Undocumented dependency: mastery correlates ${correlation.toFixed(2)} across ` +
        `${candidate.pairs.length} learners, only ${(masteredBAnyway * 100).toFixed(0)}% of ` +
        'learners weak on the first concept master the second, and it is typically reached ' +
        `${Math.abs(meanOrdering).toFixed(0)} days earlier. Nobody authored this edge.`,
    });
  }

  proposals.sort((a, b) => b.evidence * b.confidence - a.evidence * a.confidence);
  return proposals;
}

/**
 * Detect concepts that should be split.
 *
 * A concept whose items show BIMODAL difficulty is usually two ideas sharing a
 * label. Learners master one cluster and fail the other, and the single mastery
 * number averages them into a lie — it reports 0.5 for someone who is fluent at
 * half of it and helpless at the rest, and the scheduler then serves them a mix
 * they experience as random.
 */
export interface ItemDifficultyProfile {
  readonly itemId: UUID;
  readonly difficulty: number;
  readonly responseCount: number;
}

export function detectSplitCandidates(
  conceptId: UUID,
  items: readonly ItemDifficultyProfile[],
  minItems = 20,
): GraphProposal | null {
  const usable = items.filter((i) => i.responseCount >= 30);
  if (usable.length < minItems) return null;

  const difficulties = usable.map((i) => i.difficulty);
  const sd = standardDeviation(difficulties);

  // Wide spread is necessary but not sufficient — it could be one concept with
  // easy and hard variants, which is fine and normal.
  if (sd < 0.9) return null;

  const bimodality = assessBimodality(difficulties);
  if (bimodality.separation < 1.2) return null;

  return {
    kind: 'split_concept',
    fromConcept: conceptId,
    toConcept: null,
    newStrength: null,
    currentStrength: null,
    evidence: round3(bimodality.separation),
    sampleSize: usable.length,
    confidence: clamp(bimodality.separation / 3, 0.1, 0.8),
    rationale:
      `Item difficulty is bimodal: clusters at ${bimodality.lowerMean.toFixed(2)} and ` +
      `${bimodality.upperMean.toFixed(2)} logits, separated by ` +
      `${bimodality.separation.toFixed(2)}. This concept probably contains two distinct skills, ` +
      'and a single mastery number for it averages fluency in one with helplessness in the ' +
      'other — which then makes the scheduler look random to the learner.',
  };
}

interface BimodalityResult {
  readonly separation: number;
  readonly lowerMean: number;
  readonly upperMean: number;
}

/**
 * Two-means separation, computed by a small 1-D k-means.
 *
 * Deliberately simple: this only ever produces a PROPOSAL for human review, so
 * a more sophisticated mixture model would add failure modes without adding
 * decisions. Nothing here edits the graph on its own.
 */
function assessBimodality(values: readonly number[]): BimodalityResult {
  const sorted = [...values].sort((a, b) => a - b);
  let lowerCentroid = sorted[Math.floor(sorted.length * 0.25)]!;
  let upperCentroid = sorted[Math.floor(sorted.length * 0.75)]!;

  for (let iteration = 0; iteration < 20; iteration++) {
    const lower: number[] = [];
    const upper: number[] = [];
    for (const v of sorted) {
      if (Math.abs(v - lowerCentroid) <= Math.abs(v - upperCentroid)) lower.push(v);
      else upper.push(v);
    }
    if (lower.length === 0 || upper.length === 0) break;

    const newLower = mean(lower);
    const newUpper = mean(upper);
    if (Math.abs(newLower - lowerCentroid) < 1e-6 && Math.abs(newUpper - upperCentroid) < 1e-6) {
      lowerCentroid = newLower;
      upperCentroid = newUpper;
      break;
    }
    lowerCentroid = newLower;
    upperCentroid = newUpper;
  }

  const withinSd = standardDeviation(values);
  return {
    separation: withinSd > 0 ? (upperCentroid - lowerCentroid) / withinSd : 0,
    lowerMean: lowerCentroid,
    upperMean: upperCentroid,
  };
}

/**
 * Decide which proposals may apply automatically.
 *
 * Strength adjustments are reversible, bounded and low-blast-radius, so they
 * apply automatically above a confidence bar. Structural changes — adding or
 * removing edges, splitting concepts — always go to a human, because they change
 * what learners are allowed to reach and a mistake there is not silently
 * absorbed.
 */
export function partitionProposals(proposals: readonly GraphProposal[]): {
  autoApply: readonly GraphProposal[];
  humanReview: readonly GraphProposal[];
} {
  const autoApply: GraphProposal[] = [];
  const humanReview: GraphProposal[] = [];

  for (const p of proposals) {
    const isStrengthOnly = p.kind === 'strengthen_edge' || p.kind === 'weaken_edge';
    if (isStrengthOnly && p.confidence >= 0.5 && p.sampleSize >= MIN_LEARNERS_FOR_EDGE_CLAIM) {
      autoApply.push(p);
    } else {
      humanReview.push(p);
    }
  }

  return { autoApply, humanReview };
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
