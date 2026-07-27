/**
 * On-demand generation, and the gate that keeps it honest.
 *
 * THE CAPABILITY
 * A learner asks for something we have no content for. Rather than "no results",
 * the system generates a concept scaffold, items and explanations in real time,
 * and — this is the part that compounds — SAVES them. The next learner who wants
 * the same thing finds it already there, already partly calibrated by the first
 * learner's responses. Cold start is solved once per topic, by the first person
 * who wants it, and every subsequent learner inherits the work.
 *
 * THE PROBLEM THIS CREATES, AND WHY IT IS EXISTENTIAL
 * Everything this platform sells rests on the claim that our measurement is
 * trustworthy. Generated content that is subtly wrong — a plausible-looking item
 * with a miskeyed answer, an explanation with a confident error — does not merely
 * teach one person one wrong thing. It corrupts the ITEM BANK, which corrupts
 * calibration, which corrupts every mastery estimate downstream, which corrupts
 * the credential. And it does so invisibly.
 *
 * So generated content is treated as an UNTRUSTED CONTRIBUTION that must earn
 * its way in, exactly like a contribution from an anonymous stranger. It enters
 * quarantine. It carries zero evidential weight until it has proven itself
 * statistically. It is retired automatically the moment its statistics look
 * wrong.
 *
 * We already built the machine for this: the automated item quality control that
 * lets us accept community content at scale. Generated content goes through the
 * same gate, with a stricter threshold, because a language model is a far more
 * prolific contributor than any human and can therefore do far more damage
 * before anyone notices.
 */

import { assessItemQuality, QC_THRESHOLDS } from '../psychometrics/quality.js';
import type { IrtParameters, ItemStatistics, UUID } from '../types.js';

export type ContentProvenance =
  /** Authored by an identified human contributor. */
  | 'human_authored'
  /** Digitised from an official past paper. */
  | 'official_source'
  /** Generated on demand by a model, unreviewed. */
  | 'ai_generated'
  /** Model-generated, then edited and signed off by a human. */
  | 'ai_assisted_human_reviewed'
  /** Generated, and has since passed statistical validation on real responses. */
  | 'ai_generated_validated';

export type QuarantineState =
  /** Not yet served to anyone. */
  | 'quarantined'
  /** Served, but contributes NO evidential weight while it proves itself. */
  | 'probationary'
  /** Passed statistical validation. Contributes normally. */
  | 'validated'
  /** Failed. Withdrawn from circulation. */
  | 'rejected';

export interface GeneratedItemRecord {
  readonly itemId: UUID;
  readonly provenance: ContentProvenance;
  readonly state: QuarantineState;
  /** Responses collected while probationary. */
  readonly probationResponses: number;
  readonly statistics: ItemStatistics | null;
  readonly irtParams: IrtParameters | null;
  /** Model identifier and prompt hash, for recall if a systematic fault is found. */
  readonly generatorRef: string;
  readonly createdAt: Date;
}

/**
 * Responses required before a generated item can be trusted.
 *
 * Higher than the human threshold. A human contributor stakes their reputation
 * on each item and produces a handful; a model produces thousands and stakes
 * nothing, so the evidential bar has to carry the weight the reputation would
 * otherwise carry.
 */
export const AI_PROBATION_RESPONSES = 120;

/** Stricter than QC_THRESHOLDS for the same reason. */
export const AI_QUALITY_THRESHOLDS = Object.freeze({
  minPointBiserial: 0.2,
  minDiscrimination: 0.55,
  maxPValue: 0.92,
  minPValue: 0.2,
});

export interface ValidationVerdict {
  readonly state: QuarantineState;
  readonly provenance: ContentProvenance;
  /** Evidential weight this item's responses carry, 0..1. */
  readonly evidenceWeight: number;
  readonly reasons: readonly string[];
  readonly suspectedMiskey: boolean;
}

/**
 * Decide whether a generated item may graduate from probation.
 *
 * PROBATIONARY ITEMS ARE SERVED BUT CARRY ZERO EVIDENTIAL WEIGHT. That is the
 * key design decision and it resolves the tension cleanly: we cannot validate an
 * item without serving it, and we cannot afford for an unvalidated item to move
 * a mastery estimate. So the learner sees it and answers it, the response is
 * recorded for the item's own calibration, and the learner's mastery is
 * untouched until the item has earned the right to move it.
 *
 * The cost is a slightly less efficient session. The alternative is a credential
 * built partly on unvalidated machine output, which is not a cost we can pay.
 */
export function validateGeneratedItem(record: GeneratedItemRecord): ValidationVerdict {
  if (record.provenance === 'human_authored' || record.provenance === 'official_source') {
    return {
      state: 'validated',
      provenance: record.provenance,
      evidenceWeight: 1,
      reasons: ['human-authored or official content does not require AI probation'],
      suspectedMiskey: false,
    };
  }

  // Not yet enough data to judge. Keep serving, keep withholding weight.
  if (record.probationResponses < AI_PROBATION_RESPONSES || record.statistics === null) {
    return {
      state: 'probationary',
      provenance: record.provenance,
      evidenceWeight: 0,
      reasons: [
        `${record.probationResponses} of ${AI_PROBATION_RESPONSES} probation responses collected. ` +
          'Served to learners, but contributing nothing to mastery estimates until validated.',
      ],
      suspectedMiskey: false,
    };
  }

  const stats = record.statistics;
  const reasons: string[] = [];
  let failed = false;

  // ── Miskey detection first: the most damaging defect ──
  // A generated item with a wrong answer key actively teaches the wrong thing
  // AND penalises the learners who know best.
  const suspectedMiskey = stats.pointBiserial < 0;
  if (suspectedMiskey) {
    reasons.push(
      `negative point-biserial (${stats.pointBiserial.toFixed(3)}): stronger learners are ` +
        'answering this "incorrectly", which almost always means the generated answer key is wrong',
    );
    failed = true;
  } else if (stats.pointBiserial < AI_QUALITY_THRESHOLDS.minPointBiserial) {
    reasons.push(
      `point-biserial ${stats.pointBiserial.toFixed(3)} below the ${AI_QUALITY_THRESHOLDS.minPointBiserial} ` +
        'bar for generated content',
    );
    failed = true;
  }

  if (stats.pValue > AI_QUALITY_THRESHOLDS.maxPValue) {
    reasons.push(`p-value ${stats.pValue.toFixed(3)}: too easy to carry information`);
    failed = true;
  }
  if (stats.pValue < AI_QUALITY_THRESHOLDS.minPValue) {
    reasons.push(
      `p-value ${stats.pValue.toFixed(3)}: near-universal failure, which for generated content ` +
        'usually means an ambiguous stem or a second defensible answer',
    );
    failed = true;
  }

  if (
    record.irtParams &&
    record.irtParams.calibratedN >= 200 &&
    record.irtParams.a < AI_QUALITY_THRESHOLDS.minDiscrimination
  ) {
    reasons.push(
      `discrimination ${record.irtParams.a.toFixed(2)} below the ${AI_QUALITY_THRESHOLDS.minDiscrimination} ` +
        'bar: the item does not separate learners who know from those who do not',
    );
    failed = true;
  }

  if (failed) {
    return {
      state: 'rejected',
      provenance: record.provenance,
      evidenceWeight: 0,
      reasons,
      suspectedMiskey,
    };
  }

  return {
    state: 'validated',
    provenance: 'ai_generated_validated',
    evidenceWeight: 1,
    reasons: [
      `passed validation on ${record.probationResponses} responses: ` +
        `p=${stats.pValue.toFixed(2)}, point-biserial=${stats.pointBiserial.toFixed(2)}. ` +
        'This item is now indistinguishable in quality from human-authored content, and is ' +
        'treated as such.',
    ],
    suspectedMiskey: false,
  };
}

/**
 * Detect a systematically faulty generator.
 *
 * Individual bad items are expected and handled. The dangerous case is a
 * generator, prompt version or model revision producing a CLASS of bad items —
 * because the failure is correlated, it is invisible in per-item statistics, and
 * it can poison a whole domain before anyone notices.
 *
 * When a generator's rejection rate is anomalous, everything it produced is
 * recalled, not just the items that individually failed.
 */
export interface GeneratorHealth {
  readonly generatorRef: string;
  readonly itemsGenerated: number;
  readonly itemsValidated: number;
  readonly itemsRejected: number;
  readonly miskeyCount: number;
}

export interface GeneratorVerdict {
  readonly healthy: boolean;
  readonly rejectionRate: number;
  readonly miskeyRate: number;
  /** True when everything from this generator should be pulled. */
  readonly recallAll: boolean;
  readonly rationale: string;
}

/** Above this rejection rate the generator itself is the problem. */
export const GENERATOR_REJECTION_CEILING = 0.25;
/** Miskeys are the worst failure, so they have their own much lower ceiling. */
export const GENERATOR_MISKEY_CEILING = 0.05;

export function assessGeneratorHealth(health: GeneratorHealth): GeneratorVerdict {
  const judged = health.itemsValidated + health.itemsRejected;

  if (judged < 30) {
    return {
      healthy: true,
      rejectionRate: 0,
      miskeyRate: 0,
      recallAll: false,
      rationale: `only ${judged} items judged so far; too few to assess the generator itself`,
    };
  }

  const rejectionRate = health.itemsRejected / judged;
  const miskeyRate = health.miskeyCount / judged;

  if (miskeyRate > GENERATOR_MISKEY_CEILING) {
    return {
      healthy: false,
      rejectionRate: round3(rejectionRate),
      miskeyRate: round3(miskeyRate),
      recallAll: true,
      rationale:
        `${(miskeyRate * 100).toFixed(1)}% of judged items from this generator had a suspected ` +
        `wrong answer key, above the ${GENERATOR_MISKEY_CEILING * 100}% ceiling. A miskey rate ` +
        'this high indicates a systematic fault, not bad luck. Every item from this generator is ' +
        'recalled pending review — including those that individually passed, because the failure ' +
        'is correlated and per-item statistics cannot see it.',
    };
  }

  if (rejectionRate > GENERATOR_REJECTION_CEILING) {
    return {
      healthy: false,
      rejectionRate: round3(rejectionRate),
      miskeyRate: round3(miskeyRate),
      recallAll: false,
      rationale:
        `${(rejectionRate * 100).toFixed(1)}% rejection rate, above the ` +
        `${GENERATOR_REJECTION_CEILING * 100}% ceiling. This generator is suspended for new ` +
        'generation; already-validated items stand.',
    };
  }

  return {
    healthy: true,
    rejectionRate: round3(rejectionRate),
    miskeyRate: round3(miskeyRate),
    recallAll: false,
    rationale: `${(rejectionRate * 100).toFixed(1)}% rejection rate across ${judged} judged items.`,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Generation requests
// ─────────────────────────────────────────────────────────────────────────────

export interface TopicRequest {
  /** What the learner actually typed. */
  readonly rawQuery: string;
  /** Concepts already in the graph that are semantically close. */
  readonly nearestConcepts: readonly { conceptId: UUID; slug: string; similarity: number }[];
  readonly requestedBy: UUID;
}

export type RequestResolution =
  /** Close enough to existing content; route there instead of generating. */
  | { kind: 'route_to_existing'; conceptId: UUID; similarity: number; rationale: string }
  /** Genuinely new. Generate a scaffold. */
  | { kind: 'generate'; rationale: string }
  /** Cannot or should not generate. */
  | { kind: 'decline'; reason: string };

/** Similarity above which we route rather than generate. */
export const ROUTE_TO_EXISTING_THRESHOLD = 0.86;

/**
 * Decide what to do with a request for a topic.
 *
 * The default is to route to existing content, not to generate. Generating a
 * near-duplicate of an existing concept is actively harmful: it splits the
 * response data across two nodes, so BOTH stay under-calibrated forever, and it
 * fragments the graph in a way that is expensive to undo. The cheapest moment to
 * prevent a duplicate is before it exists.
 */
export function resolveTopicRequest(request: TopicRequest): RequestResolution {
  const query = request.rawQuery.trim();

  if (query.length < 3) {
    return { kind: 'decline', reason: 'query too short to identify a topic' };
  }
  if (query.length > 300) {
    return {
      kind: 'decline',
      reason:
        'query is too broad to be a single concept. Ask for something more specific and we can ' +
        'build a path through it.',
    };
  }

  const nearest = request.nearestConcepts[0];
  if (nearest && nearest.similarity >= ROUTE_TO_EXISTING_THRESHOLD) {
    return {
      kind: 'route_to_existing',
      conceptId: nearest.conceptId,
      similarity: nearest.similarity,
      rationale:
        `We already have '${nearest.slug}', which is ${(nearest.similarity * 100).toFixed(0)}% ` +
        'semantically equivalent. Routing you there rather than generating a duplicate — a ' +
        'duplicate would split the response data and leave both versions permanently ' +
        'under-calibrated.',
    };
  }

  return {
    kind: 'generate',
    rationale: nearest
      ? `Closest existing concept is '${nearest.slug}' at ${(nearest.similarity * 100).toFixed(0)}% ` +
        'similarity, below the routing threshold. Generating new content, which will be saved ' +
        'for everyone who asks for this next.'
      : 'Nothing similar exists yet. Generating new content, which will be saved for everyone ' +
        'who asks for this next.',
  };
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
