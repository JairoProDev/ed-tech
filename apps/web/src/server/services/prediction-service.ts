/**
 * Score prediction and the daily plan.
 *
 * These two produce the screens the whole product is built to earn the right to
 * show. Both refuse to overclaim, and that refusal is implemented rather than
 * merely intended.
 */

import {
  predictExamOutcome,
  predictWithCompletedPlan,
  type PredictionResult,
} from '@diveredu/domain/prediction';
import { buildDailyPlan, type DailyPlan } from '@diveredu/domain/scheduling';
import { detectFoundationDecay, learningFrontier } from '@diveredu/domain/curriculum';
import type { MasteryState, UUID } from '@diveredu/domain';
import type { Db } from '@diveredu/db';
import { loadProgramContext, type ProgramContext } from './curriculum-service.js';
import { currentRetrievability, loadMasteryStates } from './mastery-service.js';

/**
 * Below this evidence coverage the headline number is suppressed.
 *
 * A confident forecast built from no data is exactly the lie this product
 * exists to stop telling, and it is the easiest lie in the sector to tell
 * because it looks identical to a real forecast. The gate is enforced in the
 * service, not left to the UI, because a second client would forget it.
 */
export const MIN_COVERAGE_TO_REPORT = 0.6;

export interface GoalContext {
  readonly goalId: UUID;
  readonly userId: UUID;
  readonly program: ProgramContext;
  readonly mastery: Map<UUID, MasteryState>;
  readonly targetDate: Date | null;
  readonly daysToTarget: number | null;
  readonly dailyMinutes: number;
}

export async function loadGoalContext(
  db: Db,
  userId: UUID,
  goalId: UUID,
  now = new Date(),
): Promise<GoalContext> {
  const goal = await db
    .selectFrom('learning_goals')
    .select(['id', 'user_id', 'program_id', 'target_date', 'daily_minutes'])
    .where('id', '=', goalId)
    .executeTakeFirst();

  if (!goal) throw new Error(`goal ${goalId} not found`);
  if (goal.user_id !== userId) throw new Error('goal belongs to a different learner');

  const program = await loadProgramContext(db, goal.program_id);
  const mastery = await loadMasteryStates(db, userId, [...program.scope]);

  const targetDate = goal.target_date
    ? new Date(String(goal.target_date))
    : (program.nextExamDate ?? null);

  return {
    goalId,
    userId,
    program,
    mastery,
    targetDate,
    daysToTarget: targetDate
      ? Math.max(0, Math.ceil((targetDate.getTime() - now.getTime()) / 86_400_000))
      : null,
    dailyMinutes: goal.daily_minutes,
  };
}

export interface PredictionView {
  readonly available: boolean;
  readonly suppressedReason: string | null;
  readonly current: PredictionResult | null;
  readonly ifPlanCompleted: PredictionResult | null;
  readonly pointDelta: number;
  readonly historicalCutoff: number | null;
  readonly coverage: number;
  readonly daysRemaining: number | null;
  readonly topGains: readonly {
    conceptId: UUID;
    conceptName: string;
    subject: string;
    pointGain: number;
    currentMastery: number;
  }[];
}

export function computePrediction(ctx: GoalContext, now = new Date()): PredictionView {
  const { program } = ctx;

  if (!program.blueprint) {
    return emptyPrediction(
      'This programme has no terminal examination, so there is no score to predict. ' +
        'Progress is tracked by credit and competence instead.',
    );
  }

  const input = {
    blueprint: program.blueprint,
    mastery: ctx.mastery,
    programConcepts: program.programConcepts,
    daysToExam: ctx.daysToTarget ?? 0,
    historicalCutoff: program.historicalCutoff,
    now,
    // Seeded by goal so the number is stable across refreshes. A forecast that
    // jitters by four points on reload destroys trust in the forecast.
    seed: ctx.goalId,
  };

  const current = predictExamOutcome(input);

  if (current.coverage < MIN_COVERAGE_TO_REPORT) {
    const measured = program.programConcepts.size - current.unmeasuredConcepts;
    return {
      ...emptyPrediction(
        `Only ${measured} of ${program.programConcepts.size} concepts have been measured ` +
          `(${(current.coverage * 100).toFixed(0)}% coverage). A score prediction from this ` +
          'much evidence would be mostly guesswork, so it is withheld until coverage reaches ' +
          `${MIN_COVERAGE_TO_REPORT * 100}%.`,
      ),
      coverage: current.coverage,
      daysRemaining: ctx.daysToTarget,
      historicalCutoff: program.historicalCutoff,
      topGains: withNames(current.topGains, program),
    };
  }

  const frontier = learningFrontier(program.scope, program.graph, ctx.mastery);
  const planned = new Set<UUID>([
    ...frontier.slice(0, 40).map((f) => f.conceptId),
    ...current.topGains.map((g) => g.conceptId),
  ]);

  const ifPlanCompleted = predictWithCompletedPlan(input, { plannedConceptIds: planned });

  return {
    available: true,
    suppressedReason: null,
    current,
    ifPlanCompleted,
    pointDelta: Math.round((ifPlanCompleted.p50 - current.p50) * 10) / 10,
    historicalCutoff: program.historicalCutoff,
    coverage: current.coverage,
    daysRemaining: ctx.daysToTarget,
    topGains: withNames(current.topGains, program),
  };
}

function withNames(
  gains: PredictionResult['topGains'],
  program: ProgramContext,
): PredictionView['topGains'] {
  return gains.map((g) => ({
    conceptId: g.conceptId,
    conceptName: program.conceptNames.get(g.conceptId) ?? g.conceptId,
    subject: g.subject,
    pointGain: g.pointGain,
    currentMastery: g.currentMastery,
  }));
}

function emptyPrediction(reason: string): PredictionView {
  return {
    available: false,
    suppressedReason: reason,
    current: null,
    ifPlanCompleted: null,
    pointDelta: 0,
    historicalCutoff: null,
    coverage: 0,
    daysRemaining: null,
    topGains: [],
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Daily plan
// ─────────────────────────────────────────────────────────────────────────────

export interface PlanView extends DailyPlan {
  readonly blocksWithNames: readonly {
    kind: string;
    conceptNames: readonly string[];
    itemCount: number;
    estimatedMinutes: number;
    expectedPointGain: number;
    rationale: string;
  }[];
}

export function computePlan(ctx: GoalContext, now = new Date()): PlanView {
  const plan = buildDailyPlan({
    scope: ctx.program.scope,
    graph: ctx.program.graph,
    mastery: ctx.mastery,
    programConcepts: ctx.program.programConcepts,
    objective: ctx.program.objective,
    daysToTarget: ctx.daysToTarget,
    totalPoints: ctx.program.totalPoints,
    dailyMinutes: ctx.dailyMinutes,
    now,
  });

  return {
    ...plan,
    blocksWithNames: plan.blocks.map((b) => ({
      kind: b.kind,
      conceptNames: b.conceptIds.map((id) => ctx.program.conceptNames.get(id) ?? id),
      itemCount: b.itemCount,
      estimatedMinutes: b.estimatedMinutes,
      expectedPointGain: b.expectedPointGain,
      rationale: b.rationale,
    })),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Mastery map
// ─────────────────────────────────────────────────────────────────────────────

export interface MasteryView {
  readonly overall: number;
  readonly bySubject: readonly {
    subject: string;
    mastery: number;
    retention: number;
    conceptCount: number;
    masteredCount: number;
    expectedPoints: number;
  }[];
  readonly weakest: readonly {
    conceptId: UUID;
    conceptName: string;
    subject: string;
    mastery: number;
    retention: number;
    expectedPoints: number;
    blockedBy: readonly { conceptId: UUID; conceptName: string }[];
  }[];
  readonly decayingFoundations: readonly {
    conceptId: UUID;
    conceptName: string;
    retention: number;
    dependentsAtRisk: number;
  }[];
}

export function computeMasteryView(ctx: GoalContext, now = new Date()): MasteryView {
  const { program, mastery } = ctx;

  const subjects = new Map<
    string,
    { masterySum: number; retentionSum: number; count: number; mastered: number; points: number }
  >();

  const weakest: MasteryView['weakest'][number][] = [];

  for (const conceptId of program.scope) {
    const pc = program.programConcepts.get(conceptId);
    if (!pc) continue;

    const state = mastery.get(conceptId);
    const m = state?.mastery ?? 0;
    const r = state ? currentRetrievability(state, now) : 0;

    const bucket = subjects.get(pc.subject) ?? {
      masterySum: 0,
      retentionSum: 0,
      count: 0,
      mastered: 0,
      points: 0,
    };
    bucket.masterySum += m;
    bucket.retentionSum += r;
    bucket.count += 1;
    if (m >= 0.8) bucket.mastered += 1;
    bucket.points += pc.expectedPoints;
    subjects.set(pc.subject, bucket);

    // Rank by points at risk, not by weakness alone. A learner may be dreadful
    // at a two-point topic and mediocre at a thirty-point one; the gradebook
    // says fix the first, the arithmetic says fix the second.
    if (m < 0.8) {
      const prereqs = program.graph
        .prerequisites(conceptId)
        .filter((e) => (mastery.get(e.from)?.mastery ?? 0) < 0.65 && e.strength >= 0.5)
        .map((e) => ({
          conceptId: e.from,
          conceptName: program.conceptNames.get(e.from) ?? e.from,
        }));

      weakest.push({
        conceptId,
        conceptName: program.conceptNames.get(conceptId) ?? conceptId,
        subject: pc.subject,
        mastery: m,
        retention: r,
        expectedPoints: pc.expectedPoints,
        blockedBy: prereqs,
      });
    }
  }

  weakest.sort((a, b) => b.expectedPoints * (1 - b.mastery) - a.expectedPoints * (1 - a.mastery));

  const decayed = detectFoundationDecay(program.scope, program.graph, mastery, now).map((d) => ({
    conceptId: d.conceptId,
    conceptName: program.conceptNames.get(d.conceptId) ?? d.conceptId,
    retention: Math.round(d.retrievability * 1000) / 1000,
    dependentsAtRisk: d.dependentsAtRisk,
  }));

  let overallSum = 0;
  let overallCount = 0;
  for (const bucket of subjects.values()) {
    overallSum += bucket.masterySum;
    overallCount += bucket.count;
  }

  return {
    overall: overallCount > 0 ? overallSum / overallCount : 0,
    bySubject: [...subjects.entries()]
      .map(([subject, b]) => ({
        subject,
        mastery: b.count > 0 ? b.masterySum / b.count : 0,
        retention: b.count > 0 ? b.retentionSum / b.count : 0,
        conceptCount: b.count,
        masteredCount: b.mastered,
        expectedPoints: b.points,
      }))
      .sort((a, b) => b.expectedPoints - a.expectedPoints),
    weakest: weakest.slice(0, 12),
    decayingFoundations: decayed.slice(0, 8),
  };
}
