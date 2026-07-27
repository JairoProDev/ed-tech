/**
 * Productive failure: problem-solving BEFORE instruction.
 *
 * EVIDENCE
 * Sinha & Kapur (2021), 53 studies, 166 comparisons, >12,000 participants:
 * problem-solving followed by instruction (PS-I) beats instruction followed by
 * problem-solving (I-PS) on conceptual understanding and transfer,
 * g = 0.36 [0.20, 0.51], without harming procedural knowledge. With high
 * fidelity to the design principles, g rises to 0.37–0.58.
 *
 * The mechanism is not the failure itself. Attempting a problem first activates
 * prior knowledge, surfaces the learner's own (usually wrong) intuitions, and
 * — critically — makes them aware of the gap that the subsequent instruction
 * fills. Instruction landing on a prepared mind is worth far more than the same
 * instruction landing on an unprepared one.
 *
 * ⚠️ THE MODERATORS ARE NOT OPTIONAL
 *
 * The same meta-analysis found contrasting trends where effect sizes favoured
 * DIRECT INSTRUCTION:
 *
 *   · learners in roughly second to fifth grade (ages ~7–11)
 *   · domain-general skills, as opposed to domain-specific content
 *
 * This platform serves primary school and medical school from the same engine.
 * Applying productive failure uniformly would actively harm our youngest users
 * — we would be running an intervention on children in precisely the population
 * where the evidence says it backfires.
 *
 * So this module's most important job is REFUSING. It says no more often than
 * it says yes, and every refusal names the moderator responsible.
 */

import type { MasteryState } from '../types.js';

export type InstructionalSequence =
  /** Problem first, instruction after. The productive failure design. */
  | 'problem_then_instruction'
  /** Instruction first, problem after. The safe default. */
  | 'instruction_then_problem';

export type ConceptType =
  /** Specific content within a domain: stoichiometry, the Krebs cycle. */
  | 'domain_specific'
  /** Transferable skill: study strategy, general problem-solving heuristics. */
  | 'domain_general';

export interface ProductiveFailureContext {
  /** Learner age in years. Null when unknown — treated conservatively. */
  readonly learnerAgeYears: number | null;
  readonly conceptType: ConceptType;
  readonly mastery: MasteryState | undefined;
  /**
   * Mastery of the concept's prerequisites, 0..1. Productive failure requires
   * enough prior knowledge to generate representations worth contrasting. With
   * nothing to activate, struggle is just floundering.
   */
  readonly prerequisiteReadiness: number;
  /**
   * Whether the learner is under time pressure toward a near assessment.
   * PS-I costs more time up front and repays it in transfer; days before an
   * exam that trade is wrong.
   */
  readonly daysToTarget: number | null;
  /** Recent consecutive failures across any concept. Guards against demoralisation. */
  readonly recentFailureStreak: number;
}

export interface SequenceDecision {
  readonly sequence: InstructionalSequence;
  /** The moderator that decided it, when the answer was no. */
  readonly blockedBy: string | null;
  readonly rationale: string;
  /** Expected effect size we are claiming, for the record. Null when direct. */
  readonly expectedEffectSize: number | null;
}

/** Ages where the meta-analysis found direct instruction superior. */
export const PF_AGE_FLOOR = 12;

/** Minimum prerequisite readiness for struggle to be productive rather than futile. */
export const PF_PREREQUISITE_FLOOR = 0.5;

/** Below this many days to a target, stop spending time on transfer. */
export const PF_TIME_PRESSURE_DAYS = 14;

/** A learner on a losing run needs a win, not a designed struggle. */
export const PF_FAILURE_STREAK_CEILING = 3;

/**
 * Decide the instructional sequence.
 *
 * Defaults to direct instruction and requires every condition to be met before
 * choosing productive failure. That asymmetry is deliberate: the downside of
 * wrongly choosing PS-I (a child flounders and concludes they are bad at the
 * subject) is far worse than the downside of wrongly choosing I-PS (a capable
 * learner gets a slightly less efficient but perfectly effective lesson).
 */
export function selectSequence(ctx: ProductiveFailureContext): SequenceDecision {
  // ── Moderator 1: age ──
  if (ctx.learnerAgeYears !== null && ctx.learnerAgeYears < PF_AGE_FLOOR) {
    return direct(
      'learner_age',
      `Productive failure's measured benefit reverses for learners around ages 7–11, where ` +
        `effect sizes favour direct instruction. This learner is ${ctx.learnerAgeYears}, so we ` +
        'teach first and practise after.',
    );
  }

  // Unknown age is treated as possibly young. We serve primary school; guessing
  // "probably an adult" would be guessing in the direction that causes harm.
  if (ctx.learnerAgeYears === null) {
    return direct(
      'unknown_age',
      'Learner age is unknown. Because productive failure can harm younger learners, we default ' +
        'to direct instruction until we know.',
    );
  }

  // ── Moderator 2: concept type ──
  if (ctx.conceptType === 'domain_general') {
    return direct(
      'domain_general_skill',
      'For domain-general skills the evidence favours direct instruction. Productive failure ' +
        "works by contrasting a learner's own representations against a canonical one, and " +
        'general skills lack the concrete representations that makes possible.',
    );
  }

  // ── Precondition: enough prior knowledge to struggle productively ──
  if (ctx.prerequisiteReadiness < PF_PREREQUISITE_FLOOR) {
    return direct(
      'insufficient_prior_knowledge',
      `Prerequisite readiness is ${(ctx.prerequisiteReadiness * 100).toFixed(0)}%. Productive ` +
        'failure needs enough prior knowledge to generate ideas worth contrasting; below that ' +
        'threshold struggle is floundering, not productive.',
    );
  }

  // ── Precondition: not already mastered ──
  const mastery = ctx.mastery?.mastery ?? 0;
  if (mastery > 0.7) {
    return direct(
      'already_competent',
      'This learner already has a working schema here. The design is for building one, not ' +
        'for rehearsing one that exists.',
    );
  }

  // ── Precondition: time ──
  if (ctx.daysToTarget !== null && ctx.daysToTarget < PF_TIME_PRESSURE_DAYS) {
    return direct(
      'time_pressure',
      `With ${ctx.daysToTarget} days to the target date, the extra time productive failure costs ` +
        'up front will not be repaid before the assessment. It buys transfer, and there is no ' +
        'longer room for that trade.',
    );
  }

  // ── Precondition: affective state ──
  if (ctx.recentFailureStreak >= PF_FAILURE_STREAK_CEILING) {
    return direct(
      'failure_streak',
      `${ctx.recentFailureStreak} failures in a row. A designed struggle on top of an ` +
        'undesigned one is how learners conclude they cannot do this and leave.',
    );
  }

  return {
    sequence: 'problem_then_instruction',
    blockedBy: null,
    expectedEffectSize: 0.36,
    rationale:
      'You will get a problem before the explanation. You are not expected to solve it — ' +
      'attempting it first is what makes the explanation land. Learners who work this way ' +
      'understand the concept more deeply and transfer it better to new situations.',
  };
}

function direct(blockedBy: string, rationale: string): SequenceDecision {
  return {
    sequence: 'instruction_then_problem',
    blockedBy,
    expectedEffectSize: null,
    rationale,
  };
}

/**
 * Design parameters for a productive-failure activity.
 *
 * The meta-analysis found effects nearly doubled when implementations were
 * faithful to the design principles rather than merely "problem first". The two
 * that matter most are below, and an implementation missing either is not
 * productive failure — it is unsupported struggle, which has no evidence behind
 * it at all.
 */
export interface ProductiveFailureDesign {
  /**
   * The problem must admit MULTIPLE solution attempts of varying quality, so
   * the learner generates a range of representations. A problem with one
   * obvious approach produces no contrast to build on.
   */
  readonly affordsMultipleRepresentations: boolean;
  /**
   * The subsequent instruction MUST explicitly contrast the learner's own
   * attempts against the canonical solution. Simply presenting the right answer
   * afterwards discards the entire mechanism.
   */
  readonly contrastsLearnerAttempt: boolean;
  /** Learner attempts are captured so the instruction can reference them. */
  readonly capturesAttempts: boolean;
  /** The learner is told beforehand that not solving it is expected. */
  readonly framesFailureAsExpected: boolean;
}

export interface FidelityReport {
  /** 0..1 — how faithful the design is to the evidence base. */
  readonly fidelity: number;
  /** Effect size we can honestly claim at this fidelity. */
  readonly expectedEffectSize: number;
  readonly missingElements: readonly string[];
  readonly usable: boolean;
}

export function assessFidelity(design: ProductiveFailureDesign): FidelityReport {
  const missing: string[] = [];

  if (!design.affordsMultipleRepresentations) {
    missing.push(
      'the problem admits only one approach, so the learner generates nothing to contrast against',
    );
  }
  if (!design.contrastsLearnerAttempt) {
    missing.push(
      "the instruction does not contrast the learner's own attempt against the canonical " +
        'solution — this is the mechanism, not a refinement of it',
    );
  }
  if (!design.capturesAttempts) {
    missing.push('learner attempts are not captured, so the instruction cannot reference them');
  }
  if (!design.framesFailureAsExpected) {
    missing.push(
      'the learner is not told that failing to solve it is expected, so the experience reads ' +
        'as personal inadequacy rather than as designed',
    );
  }

  const fidelity = (4 - missing.length) / 4;

  // Below full fidelity on the two load-bearing elements, this is not the
  // intervention that was studied and we must not claim its effect size.
  const usable = design.affordsMultipleRepresentations && design.contrastsLearnerAttempt;

  return {
    fidelity,
    // Linear interpolation between the meta-analytic bound and the high-fidelity
    // bound, floored at zero when the design is not the studied intervention.
    expectedEffectSize: usable ? 0.36 + (0.58 - 0.36) * fidelity : 0,
    missingElements: missing,
    usable,
  };
}
