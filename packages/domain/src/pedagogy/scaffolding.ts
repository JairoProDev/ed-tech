/**
 * Instructional scaffolding driven by the expertise reversal effect.
 *
 * EVIDENCE
 * Instructional support that helps a novice actively HARMS an expert. The
 * mechanism is cognitive load: multiple elements a novice must hold separately
 * in working memory are a single schema to an expert, so redundant guidance
 * consumes capacity that would otherwise go to the problem itself. This is the
 * expertise reversal effect (Kalyuga et al.), and the guidance-fading effect is
 * its prescription: support must decrease as expertise grows.
 *
 * WHY THIS IS OUR STRONGEST PERSONALISATION SIGNAL
 * Nearly every platform delivers the same explanation to every learner forever,
 * which is optimal for nobody. Course-week-based fading is barely better: it
 * fades on calendar time rather than on evidence, so a struggling learner loses
 * support they still need while a fast one keeps scaffolding that is now
 * actively slowing them down.
 *
 * We already estimate per-concept mastery WITH a standard error. That lets us
 * fade on measured competence, per learner, per concept. This is genuine
 * personalisation and — unlike learning-styles matching — it is grounded in
 * replicated evidence.
 *
 * THE UNCERTAINTY RULE
 * When the mastery estimate is imprecise we deliberately scaffold MORE than the
 * point estimate suggests. The asymmetry is not symmetric in cost: over-supporting
 * a competent learner wastes some of their time, while under-supporting a
 * struggling one produces failure, and failure early in a concept is where
 * learners quit.
 */

import { clamp } from '../math/stats.js';
import type { MasteryState, UUID } from '../types.js';

/**
 * The support ladder, from most to least guidance.
 *
 * Each rung is a genuinely different interaction, not a cosmetic variation.
 */
export type ScaffoldLevel =
  /** Fully worked solution, every step shown and justified. Study, do not solve. */
  | 'worked_example'
  /** Solution with the final steps removed for the learner to complete. */
  | 'completion_problem'
  /** Only the first step and the method named; the rest is theirs. */
  | 'faded_guidance'
  /** Bare problem, hints available on request. */
  | 'independent'
  /** Bare problem, no hints, contributes full evidential weight. */
  | 'assessment';

export const SCAFFOLD_ORDER: readonly ScaffoldLevel[] = [
  'worked_example',
  'completion_problem',
  'faded_guidance',
  'independent',
  'assessment',
];

export interface ScaffoldDecision {
  readonly level: ScaffoldLevel;
  /** 0..1 — how much instructional support is being supplied. */
  readonly supportFraction: number;
  /** Why this level was chosen. Surfaced in the "why am I seeing this?" panel. */
  readonly rationale: string;
  /** True when uncertainty, not mastery, drove the decision. */
  readonly uncertaintyDriven: boolean;
}

/**
 * Mastery thresholds at which each rung becomes appropriate.
 *
 * These are the transition points of the fading schedule. They are intentionally
 * conservative at the bottom: a learner below 0.25 has essentially no schema to
 * attach a problem to, and asking them to solve one produces floundering rather
 * than productive struggle.
 */
export const SCAFFOLD_THRESHOLDS = Object.freeze({
  completionProblem: 0.25,
  fadedGuidance: 0.45,
  independent: 0.65,
  assessment: 0.85,
});

/** Above this standard error the estimate is too imprecise to fade on. */
export const SCAFFOLD_UNCERTAINTY_CEILING = 0.18;

export interface ScaffoldContext {
  readonly mastery: MasteryState | undefined;
  /**
   * Element interactivity of the concept, 1..10. High-interactivity material
   * (simultaneous equations, acid-base balance) imposes intrinsic load that
   * cannot be reduced by presentation, so it needs support for longer.
   */
  readonly elementInteractivity: number;
  /** Recent consecutive failures on this concept. Triggers a support increase. */
  readonly consecutiveFailures: number;
  /**
   * The learner explicitly asked for a harder or easier presentation.
   * Autonomy is one of the two needs gamification measurably supports, so a
   * declared preference outranks the model within safe bounds.
   */
  readonly learnerRequest?: 'more_support' | 'less_support' | null;
}

export function selectScaffold(ctx: ScaffoldContext): ScaffoldDecision {
  const mastery = ctx.mastery?.mastery ?? 0;
  const se = ctx.mastery?.masterySe ?? 0.5;

  // ── Start from the point estimate ──
  let index = levelIndexForMastery(mastery);
  let uncertaintyDriven = false;

  // ── Uncertainty pulls support UP, never down ──
  // See the module header: the two errors do not cost the same.
  if (se > SCAFFOLD_UNCERTAINTY_CEILING && index > 0) {
    index -= 1;
    uncertaintyDriven = true;
  }

  // ── High element interactivity holds support for longer ──
  // Intrinsic load is a property of the material, not of the presentation, so
  // it cannot be designed away — only supported through.
  if (ctx.elementInteractivity >= 7 && index > 0) {
    index -= 1;
  }

  // ── Repeated failure is the clearest possible signal of under-support ──
  if (ctx.consecutiveFailures >= 2 && index > 0) {
    index -= 1;
  }
  if (ctx.consecutiveFailures >= 4 && index > 0) {
    index -= 1;
  }

  // ── Declared preference, bounded ──
  // A learner may always ask for more support. They may ask for less, but not
  // past the point where the evidence says they will simply fail: honouring
  // that request would be respecting autonomy at the cost of competence, and
  // the two needs are not tradeable.
  if (ctx.learnerRequest === 'more_support') {
    index = Math.max(0, index - 1);
  } else if (
    ctx.learnerRequest === 'less_support' &&
    mastery >= SCAFFOLD_THRESHOLDS.completionProblem
  ) {
    index = Math.min(SCAFFOLD_ORDER.length - 1, index + 1);
  }

  index = clamp(index, 0, SCAFFOLD_ORDER.length - 1);
  const level = SCAFFOLD_ORDER[index]!;

  return {
    level,
    supportFraction: supportFractionFor(level),
    uncertaintyDriven,
    rationale: explain(level, mastery, se, ctx, uncertaintyDriven),
  };
}

function levelIndexForMastery(mastery: number): number {
  if (mastery >= SCAFFOLD_THRESHOLDS.assessment) return 4;
  if (mastery >= SCAFFOLD_THRESHOLDS.independent) return 3;
  if (mastery >= SCAFFOLD_THRESHOLDS.fadedGuidance) return 2;
  if (mastery >= SCAFFOLD_THRESHOLDS.completionProblem) return 1;
  return 0;
}

function supportFractionFor(level: ScaffoldLevel): number {
  switch (level) {
    case 'worked_example':
      return 1;
    case 'completion_problem':
      return 0.7;
    case 'faded_guidance':
      return 0.4;
    case 'independent':
      return 0.15;
    case 'assessment':
      return 0;
  }
}

function explain(
  level: ScaffoldLevel,
  mastery: number,
  se: number,
  ctx: ScaffoldContext,
  uncertaintyDriven: boolean,
): string {
  const pct = (mastery * 100).toFixed(0);

  if (ctx.consecutiveFailures >= 2) {
    return (
      `You have missed ${ctx.consecutiveFailures} in a row on this, so we have stepped the ` +
      'support back up. That is the system adjusting, not you failing.'
    );
  }

  if (uncertaintyDriven) {
    return (
      `We do not have enough evidence yet to know your level here precisely ` +
      `(estimate ${pct}% ± ${(se * 100).toFixed(0)}%), so we are showing more support than the ` +
      'estimate alone suggests. It will fade as we learn more about you.'
    );
  }

  switch (level) {
    case 'worked_example':
      return 'New material. A fully worked solution to study before you attempt one yourself.';
    case 'completion_problem':
      return `At ${pct}% mastery, the most efficient step is finishing a partly solved problem rather than starting from scratch.`;
    case 'faded_guidance':
      return `At ${pct}%, you get the first step and the method. The rest is yours.`;
    case 'independent':
      return `At ${pct}%, worked examples would now slow you down. Hints are there if you want them.`;
    case 'assessment':
      return `At ${pct}%, you are past the point where guidance helps. This one counts at full weight.`;
  }
}

/**
 * Cognitive load estimate for a presentation.
 *
 * Three components, following Sweller:
 *   INTRINSIC   — element interactivity of the material. Irreducible.
 *   EXTRANEOUS  — imposed by poor presentation. Always worth eliminating.
 *   GERMANE     — effort that builds schema. The only kind worth spending on.
 *
 * The design goal is not "minimise load", which is the common misreading. It is
 * to eliminate extraneous load so that the learner's finite capacity goes to
 * germane processing instead.
 */
export interface CognitiveLoadEstimate {
  readonly intrinsic: number;
  readonly extraneous: number;
  readonly germane: number;
  readonly total: number;
  /** True when total exceeds plausible working-memory capacity. */
  readonly overloaded: boolean;
  readonly recommendation: string;
}

export interface LoadInputs {
  readonly elementInteractivity: number;
  readonly masteryOfConcept: number;
  /** Distinct representations shown at once (text + diagram + formula + audio). */
  readonly simultaneousRepresentations: number;
  /** True when the learner must hold information from elsewhere on screen. */
  readonly splitAttention: boolean;
  /** True when the same content is duplicated across representations. */
  readonly redundantContent: boolean;
  readonly scaffoldSupport: number;
}

const WORKING_MEMORY_CAPACITY = 7;

export function estimateCognitiveLoad(inputs: LoadInputs): CognitiveLoadEstimate {
  // Expertise reduces intrinsic load: what a novice holds as N elements, an
  // expert holds as one schema.
  const schemaReduction = 1 - 0.6 * clamp(inputs.masteryOfConcept, 0, 1);
  const intrinsic = clamp(inputs.elementInteractivity * schemaReduction, 0, 10);

  // Extraneous load is what we can and must remove.
  let extraneous = 0;
  if (inputs.splitAttention) extraneous += 2;
  if (inputs.redundantContent) extraneous += 1.5;
  if (inputs.simultaneousRepresentations > 2) {
    extraneous += (inputs.simultaneousRepresentations - 2) * 0.8;
  }
  // The redundancy effect: guidance is extraneous once the learner no longer
  // needs it, which is precisely the expertise reversal effect expressed as load.
  if (inputs.masteryOfConcept > SCAFFOLD_THRESHOLDS.independent) {
    extraneous += inputs.scaffoldSupport * 2.5;
  }

  const capacityLeft = Math.max(0, WORKING_MEMORY_CAPACITY - intrinsic - extraneous);
  const germane = Math.min(capacityLeft, intrinsic * 0.5);
  const total = intrinsic + extraneous + germane;

  return {
    intrinsic: round2(intrinsic),
    extraneous: round2(extraneous),
    germane: round2(germane),
    total: round2(total),
    overloaded: total > WORKING_MEMORY_CAPACITY,
    recommendation: loadRecommendation(intrinsic, extraneous, germane, inputs),
  };
}

function loadRecommendation(
  intrinsic: number,
  extraneous: number,
  germane: number,
  inputs: LoadInputs,
): string {
  if (extraneous > 2) {
    const causes: string[] = [];
    if (inputs.splitAttention)
      causes.push('split attention — integrate the labels into the diagram');
    if (inputs.redundantContent) causes.push('redundant narration duplicating on-screen text');
    if (inputs.simultaneousRepresentations > 2)
      causes.push('too many simultaneous representations');
    if (inputs.masteryOfConcept > SCAFFOLD_THRESHOLDS.independent && inputs.scaffoldSupport > 0.3) {
      causes.push('scaffolding this learner has outgrown');
    }
    return `Extraneous load is ${extraneous.toFixed(1)}: ${causes.join('; ')}.`;
  }

  if (intrinsic + extraneous > WORKING_MEMORY_CAPACITY) {
    return (
      `Intrinsic load alone is ${intrinsic.toFixed(1)}. This material cannot be simplified, so it ` +
      'must be segmented: break it into parts and build the schema incrementally.'
    );
  }

  if (germane < 1) {
    return 'Almost no capacity is going to schema building. Either the material is trivial for this learner or presentation is consuming everything.';
  }

  return `Healthy: ${germane.toFixed(1)} of capacity is available for schema construction.`;
}

/**
 * Element interactivity of a concept, inferred from graph structure.
 *
 * Learned rather than authored, like every other parameter in this engine. A
 * concept with many prerequisites requires holding many prior elements
 * simultaneously, which is exactly what element interactivity means.
 */
export function inferElementInteractivity(params: {
  prerequisiteCount: number;
  medianTimeToMasteryMin: number | null;
  meanItemTimeMs: number | null;
}): number {
  let score = 1 + params.prerequisiteCount * 1.2;

  if (params.medianTimeToMasteryMin !== null) {
    score += clamp(params.medianTimeToMasteryMin / 30, 0, 3);
  }
  if (params.meanItemTimeMs !== null) {
    // Items that take a long time to answer generally require holding more in
    // working memory at once.
    score += clamp(params.meanItemTimeMs / 60_000, 0, 2);
  }

  return clamp(score, 1, 10);
}

export interface WorkedExampleStep {
  readonly index: number;
  readonly statement: string;
  readonly justification: string;
  /** True when this step is hidden for the learner to supply. */
  readonly faded: boolean;
}

/**
 * Fade a worked example to a given support level.
 *
 * Backward fading: the LAST steps are removed first. This is deliberate and
 * evidence-based — the final steps are the ones the learner is most likely to
 * be able to complete from the pattern just demonstrated, so removing them
 * first creates a success experience rather than a wall.
 */
export function fadeWorkedExample(
  steps: readonly WorkedExampleStep[],
  level: ScaffoldLevel,
): readonly WorkedExampleStep[] {
  if (steps.length === 0) return steps;

  const support = supportFractionFor(level);
  const shownCount = Math.round(steps.length * support);

  return steps.map((step, i) => ({
    ...step,
    faded: i >= shownCount,
  }));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
