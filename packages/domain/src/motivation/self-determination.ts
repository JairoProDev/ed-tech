/**
 * Motivation design under Self-Determination Theory.
 *
 * EVIDENCE, AND WHY IT POINTS AWAY FROM THE OBVIOUS DESIGN
 *
 * The 2024 meta-analysis of gamification in education found it has a positive
 * significant effect on perceived AUTONOMY and RELATEDNESS, and **minimal
 * impact on COMPETENCE**. That single asymmetry should determine the entire
 * design, and almost nobody lets it.
 *
 * Meanwhile the overjustification effect is real and well replicated:
 * introducing extrinsic reward for behaviour that was intrinsically motivated
 * REDUCES intrinsic motivation, because it shifts the learner's perceived cause
 * of their own behaviour from inside to outside. Points awarded for something
 * someone already wanted to do make them want it less.
 *
 * So the rule this module enforces:
 *
 *   Use game mechanics ONLY for autonomy and relatedness, where they measurably
 *   work. NEVER use them to manufacture a feeling of competence.
 *
 * Competence has to come from the honest mastery signal we already produce. It
 * is credible precisely because it is not inflated — a learner who is told they
 * are doing well when they are not will find out on exam day, and will never
 * trust the number again. Every "Great job!" on a wrong answer is a small
 * withdrawal from the only account this product has.
 */

import { clamp } from '../math/stats.js';
import type { MasteryState, UUID } from '../types.js';

export type PsychologicalNeed = 'autonomy' | 'competence' | 'relatedness';

export interface NeedState {
  /** 0..1 — how well the platform is currently supporting this need. */
  readonly autonomy: number;
  readonly competence: number;
  readonly relatedness: number;
  /** The need most in deficit. Where intervention should go. */
  readonly weakest: PsychologicalNeed;
}

export interface NeedSignals {
  // ── Autonomy ──
  /** Choices the learner actually made, vs choices offered to them. */
  readonly choicesMade: number;
  readonly choicesOffered: number;
  /** Sessions the learner initiated, vs sessions started from a notification. */
  readonly selfInitiatedSessions: number;
  readonly totalSessions: number;

  // ── Competence ──
  /** Genuine success rate. NOT adjustable for motivational purposes. */
  readonly recentAccuracy: number;
  /** Concepts crossing the mastery threshold in the recent window. */
  readonly conceptsMasteredRecently: number;
  readonly consecutiveFailures: number;

  // ── Relatedness ──
  readonly contributionsMade: number;
  readonly helpfulVotesReceived: number;
  readonly peerInteractions: number;
  readonly hasCohort: boolean;
}

export function assessNeeds(signals: NeedSignals): NeedState {
  const autonomy = clamp(
    0.35 * ratio(signals.choicesMade, signals.choicesOffered) +
      0.65 * ratio(signals.selfInitiatedSessions, signals.totalSessions),
    0,
    1,
  );

  // Competence is READ from real performance, never written to. There is no
  // path in this codebase that inflates it to make someone feel better.
  const competence = clamp(
    0.5 * clamp(signals.recentAccuracy, 0, 1) +
      0.35 * clamp(signals.conceptsMasteredRecently / 5, 0, 1) +
      0.15 * (1 - clamp(signals.consecutiveFailures / 5, 0, 1)),
    0,
    1,
  );

  const relatedness = clamp(
    0.3 * clamp(signals.contributionsMade / 5, 0, 1) +
      0.3 * clamp(signals.helpfulVotesReceived / 10, 0, 1) +
      0.2 * clamp(signals.peerInteractions / 10, 0, 1) +
      0.2 * (signals.hasCohort ? 1 : 0),
    0,
    1,
  );

  const scores: [PsychologicalNeed, number][] = [
    ['autonomy', autonomy],
    ['competence', competence],
    ['relatedness', relatedness],
  ];
  scores.sort((a, b) => a[1] - b[1]);

  return {
    autonomy: round3(autonomy),
    competence: round3(competence),
    relatedness: round3(relatedness),
    weakest: scores[0]![0],
  };
}

function ratio(numerator: number, denominator: number): number {
  return denominator > 0 ? clamp(numerator / denominator, 0, 1) : 0.5;
}

// ─────────────────────────────────────────────────────────────────────────────
// Interventions
// ─────────────────────────────────────────────────────────────────────────────

export type InterventionKind =
  | 'offer_choice'
  | 'surface_progress'
  | 'invite_contribution'
  | 'connect_to_peer'
  | 'adjust_difficulty'
  | 'explain_rationale'
  | 'none';

export interface Intervention {
  readonly kind: InterventionKind;
  readonly need: PsychologicalNeed | null;
  readonly message: string;
  /**
   * True when this intervention involves an extrinsic reward.
   * Kept explicit and auditable, because these are the ones that can backfire.
   */
  readonly usesExtrinsicReward: boolean;
}

/**
 * Choose a motivational intervention.
 *
 * Note what is NOT here: no badge for logging in, no points for time spent, no
 * confetti for a correct answer. Each of those attaches an extrinsic reward to
 * behaviour we want to be intrinsically driven, which is the documented recipe
 * for reducing the motivation it was meant to build.
 */
export function selectIntervention(needs: NeedState, signals: NeedSignals): Intervention {
  // ── Competence deficit is handled by CHANGING REALITY, not by praising ──
  // The only honest way to make a learner feel more competent is to make them
  // more competent, or to give them work they can actually succeed at.
  if (needs.competence < 0.35) {
    if (signals.consecutiveFailures >= 3) {
      return {
        kind: 'adjust_difficulty',
        need: 'competence',
        usesExtrinsicReward: false,
        message:
          'That run was too hard — that is a scheduling mistake on our side, not a verdict on ' +
          'you. We have adjusted what comes next.',
      };
    }
    return {
      kind: 'surface_progress',
      need: 'competence',
      usesExtrinsicReward: false,
      message:
        'Progress on hard material is easy to miss from the inside. Here is what has actually ' +
        'moved since you started.',
    };
  }

  if (needs.weakest === 'autonomy') {
    return {
      kind: 'offer_choice',
      need: 'autonomy',
      usesExtrinsicReward: false,
      message:
        'You have several things due. You pick which one — you know better than we do what you ' +
        'have the energy for right now.',
    };
  }

  if (needs.weakest === 'relatedness') {
    if (signals.contributionsMade === 0) {
      return {
        kind: 'invite_contribution',
        need: 'relatedness',
        usesExtrinsicReward: false,
        message:
          'You worked out something here that other people are getting stuck on. Writing down ' +
          'how you saw it would genuinely help them — and explaining it is one of the strongest ' +
          'ways to consolidate it for yourself.',
      };
    }
    return {
      kind: 'connect_to_peer',
      need: 'relatedness',
      usesExtrinsicReward: false,
      message:
        'Other people are working on this right now. Your explanation helped several of them.',
    };
  }

  return { kind: 'none', need: null, usesExtrinsicReward: false, message: '' };
}

// ─────────────────────────────────────────────────────────────────────────────
// Streaks, designed to avoid the documented failure mode
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Streak state.
 *
 * THE PROBLEM WITH STREAKS, STATED PLAINLY
 *
 * Streaks work through loss aversion: a learner with 180 days is driven by not
 * losing 180, not by wanting 181. The documented consequence is that the streak
 * becomes the goal and the learning becomes the obstacle — users complete the
 * shortest, easiest possible activity purely to keep the number alive. Critics
 * reasonably call this a dark pattern, and the anxiety it produces is real
 * enough to have its own literature.
 *
 * We keep streaks, because habit formation is genuinely valuable and the
 * mechanic genuinely works. We change three things:
 *
 *   1. A session only counts if it carried real evidential weight. The cheapest
 *      way to preserve a streak is therefore a genuinely useful session — the
 *      exploit and the intended behaviour are the same action.
 *   2. Grace days accrue automatically and are never sold. Monetising the
 *      anxiety you manufactured is the part that makes it a dark pattern.
 *   3. Past a point the number stops being displayed prominently. A streak is
 *      scaffolding for a habit; once the habit exists the scaffolding should
 *      come down rather than become the thing itself.
 */
export interface StreakState {
  readonly currentDays: number;
  readonly bestDays: number;
  readonly graceDaysAvailable: number;
  readonly lastQualifyingDate: string | null;
}

export interface StreakUpdate extends StreakState {
  readonly qualified: boolean;
  readonly graceUsed: boolean;
  readonly message: string;
  /** False once the streak should recede into the background. */
  readonly displayProminently: boolean;
}

/** Minimum evidential weight for a session to count. Blocks the trivial-session exploit. */
export const STREAK_MIN_ITEMS = 5;
export const STREAK_MIN_EVIDENCE_WEIGHT = 3.0;

/** One grace day accrues per this many qualifying days, capped. */
export const GRACE_ACCRUAL_DAYS = 7;
export const MAX_GRACE_DAYS = 3;

/** Past this, the habit is established and the counter stops being the point. */
export const STREAK_DEEMPHASIS_THRESHOLD = 60;

export interface SessionQuality {
  readonly itemsAnswered: number;
  /** Sum of per-response evidential weight (tier × integrity). */
  readonly evidenceWeight: number;
  readonly date: string;
}

export function updateStreak(state: StreakState, session: SessionQuality): StreakUpdate {
  const qualified =
    session.itemsAnswered >= STREAK_MIN_ITEMS &&
    session.evidenceWeight >= STREAK_MIN_EVIDENCE_WEIGHT;

  if (!qualified) {
    return {
      ...state,
      qualified: false,
      graceUsed: false,
      displayProminently: state.currentDays < STREAK_DEEMPHASIS_THRESHOLD,
      message:
        `A session needs at least ${STREAK_MIN_ITEMS} real attempts to count. We would rather ` +
        'you keep an honest streak than a decorative one.',
    };
  }

  const gapDays = state.lastQualifyingDate
    ? daysBetween(state.lastQualifyingDate, session.date)
    : 1;

  // Same day — already counted.
  if (gapDays === 0) {
    return {
      ...state,
      qualified: true,
      graceUsed: false,
      displayProminently: state.currentDays < STREAK_DEEMPHASIS_THRESHOLD,
      message: '',
    };
  }

  // Consecutive.
  if (gapDays === 1) {
    const next = state.currentDays + 1;
    return {
      currentDays: next,
      bestDays: Math.max(state.bestDays, next),
      graceDaysAvailable: accrueGrace(state.graceDaysAvailable, next),
      lastQualifyingDate: session.date,
      qualified: true,
      graceUsed: false,
      displayProminently: next < STREAK_DEEMPHASIS_THRESHOLD,
      message: streakMessage(next),
    };
  }

  // A gap. Spend grace if we have enough to cover it.
  const missedDays = gapDays - 1;
  if (missedDays <= state.graceDaysAvailable) {
    const next = state.currentDays + 1;
    return {
      currentDays: next,
      bestDays: Math.max(state.bestDays, next),
      graceDaysAvailable: state.graceDaysAvailable - missedDays,
      lastQualifyingDate: session.date,
      qualified: true,
      graceUsed: true,
      displayProminently: next < STREAK_DEEMPHASIS_THRESHOLD,
      message:
        missedDays === 1
          ? 'You missed a day and a grace day covered it. They build up automatically — you do ' +
            'not have to buy them and we will not ask you to.'
          : `You missed ${missedDays} days and your grace days covered them.`,
    };
  }

  // Streak ends. This message matters more than any other in the product: it is
  // read at the exact moment someone is deciding whether to quit.
  return {
    currentDays: 1,
    bestDays: state.bestDays,
    graceDaysAvailable: 0,
    lastQualifyingDate: session.date,
    qualified: true,
    graceUsed: false,
    displayProminently: true,
    message:
      `Your ${state.currentDays}-day run ended, and you came back anyway — which is the part ` +
      'that actually predicts whether people get there. Nothing you learned was lost; it is all ' +
      'still in your progress. Starting again from day one.',
  };
}

function accrueGrace(current: number, streakDays: number): number {
  if (streakDays % GRACE_ACCRUAL_DAYS !== 0) return current;
  return Math.min(MAX_GRACE_DAYS, current + 1);
}

/**
 * Streak messaging.
 *
 * Praises the process, not the person. "You have shown up 20 days" is a
 * statement about behaviour the learner controls; "you are dedicated" is a
 * statement about identity, and identity praise makes people avoid challenges
 * that might contradict it.
 */
function streakMessage(days: number): string {
  if (days === 1) return 'Day one.';
  if (days === 3) return 'Three days. This is the point where it starts becoming automatic.';
  if (days === 7) return 'A week of showing up. You have earned a grace day for when life happens.';
  if (days === 30) {
    return '30 days. The habit is doing the work now, not the willpower.';
  }
  if (days === STREAK_DEEMPHASIS_THRESHOLD) {
    return (
      'Two months. We are going to stop putting this number in front of you now — you clearly ' +
      'do not need it any more, and we would rather you came back for the learning.'
    );
  }
  if (days % 10 === 0) return `${days} days.`;
  return '';
}

function daysBetween(fromIso: string, toIso: string): number {
  const from = new Date(`${fromIso}T00:00:00Z`).getTime();
  const to = new Date(`${toIso}T00:00:00Z`).getTime();
  return Math.round((to - from) / 86_400_000);
}

// ─────────────────────────────────────────────────────────────────────────────
// Flow
// ─────────────────────────────────────────────────────────────────────────────

export type FlowState = 'anxiety' | 'flow' | 'boredom' | 'apathy';

export interface FlowAssessment {
  readonly state: FlowState;
  /** Suggested change in item difficulty, in logits. */
  readonly difficultyAdjustment: number;
  readonly rationale: string;
}

/**
 * Locate the learner in the challenge-skill space.
 *
 * Both failure modes are real and they need opposite corrections, which is why
 * a single "make it easier when they struggle" rule is not enough: a bored
 * learner who is served easier material disengages faster.
 */
export function assessFlow(params: {
  recentAccuracy: number;
  /** Observed time ÷ expected time, averaged recently. */
  meanTimeRatio: number;
  consecutiveFailures: number;
  consecutiveSuccesses: number;
  /** Session abandonment or long idle gaps. */
  disengagementSignals: number;
}): FlowAssessment {
  const { recentAccuracy, meanTimeRatio, consecutiveFailures, consecutiveSuccesses } = params;

  // Apathy: neither challenged nor engaged. The hardest state to fix, and the
  // one where difficulty adjustment alone will not help.
  if (params.disengagementSignals >= 3 && recentAccuracy > 0.55 && recentAccuracy < 0.9) {
    return {
      state: 'apathy',
      difficultyAdjustment: 0,
      rationale:
        'Performance is fine but engagement is not. This is not a difficulty problem, so ' +
        'changing difficulty will not fix it — the material needs to connect to something the ' +
        'learner actually wants.',
    };
  }

  // Anxiety: challenge exceeds skill.
  if (consecutiveFailures >= 3 || (recentAccuracy < 0.5 && meanTimeRatio > 1.5)) {
    return {
      state: 'anxiety',
      difficultyAdjustment: -0.5,
      rationale:
        'Success rate is low and answers are taking longer than expected — the classic signature ' +
        "of material above the learner's current level. Easing off protects both the learning " +
        'and the willingness to continue.',
    };
  }

  // Boredom: skill exceeds challenge.
  if (consecutiveSuccesses >= 8 || (recentAccuracy > 0.93 && meanTimeRatio < 0.6)) {
    return {
      state: 'boredom',
      difficultyAdjustment: 0.4,
      rationale:
        'Almost everything correct and faster than expected. This learner is coasting, and ' +
        'coasting is where good learners quietly stop improving.',
    };
  }

  return {
    state: 'flow',
    difficultyAdjustment: 0,
    rationale: 'Challenge and skill are well matched. Nothing to change.',
  };
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
