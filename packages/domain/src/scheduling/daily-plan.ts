/**
 * The daily plan.
 *
 * A learner opens the app and has a finite, usually small, amount of time. The
 * plan answers "what are the best N minutes I can spend right now?" and it is
 * the single most important screen in the product, because it is the one that
 * converts intention into a habit.
 *
 * The allocation problem is a knapsack with three competing claims on the budget:
 *
 *   MAINTAIN — concepts decaying toward their retention target. Deferring these
 *     is how learners lose ground they already paid for. Highest marginal value
 *     per minute, and the reason spaced repetition works at all.
 *
 *   ADVANCE — new concepts on the frontier. This is where score improvement
 *     comes from, but it is worthless if maintenance is neglected, because you
 *     are filling a leaking bucket.
 *
 *   REPAIR — concepts with high mastery but rotted foundations, or concepts
 *     where recent evidence contradicts the stored estimate. Small in volume,
 *     disproportionate in effect.
 *
 * The split is not fixed. It shifts with time-to-target and with how much
 * maintenance debt has accumulated.
 */

import { clamp } from '../math/stats.js';
import { retrievability } from '../memory/fsrs.js';
import {
  targetRetention,
  type RetentionContext,
  type RetentionObjective,
} from '../memory/retention-policy.js';
import { detectFoundationDecay, learningFrontier } from '../curriculum/readiness.js';
import type { ConceptGraph } from '../curriculum/graph.js';
import type { MasteryState, ProgramConcept, UUID } from '../types.js';

export type BlockKind = 'maintain' | 'advance' | 'repair' | 'assess';

export interface PlanBlock {
  readonly kind: BlockKind;
  readonly conceptIds: readonly UUID[];
  readonly estimatedMinutes: number;
  readonly itemCount: number;
  /** Learner-facing justification. Never omit this — opacity kills adherence. */
  readonly rationale: string;
  /** Expected points gained on the target assessment from completing this block. */
  readonly expectedPointGain: number;
}

export interface DailyPlan {
  readonly blocks: readonly PlanBlock[];
  readonly totalMinutes: number;
  readonly totalItems: number;
  /** Concepts overdue for review that the budget could not accommodate. */
  readonly deferredCount: number;
  /** Accumulated maintenance debt in minutes. Drives the "you're falling behind" warning. */
  readonly maintenanceDebtMinutes: number;
  readonly rationale: string;
}

export interface PlanContext {
  readonly scope: ReadonlySet<UUID>;
  readonly graph: ConceptGraph;
  readonly mastery: ReadonlyMap<UUID, MasteryState>;
  readonly programConcepts: ReadonlyMap<UUID, ProgramConcept>;
  readonly objective: RetentionObjective;
  readonly daysToTarget: number | null;
  readonly totalPoints: number;
  readonly dailyMinutes: number;
  readonly now: Date;
  /** Mean seconds per item, measured for this learner. Falls back to 45s. */
  readonly secondsPerItem?: number;
}

const DEFAULT_SECONDS_PER_ITEM = 45;
const MASTERY_CEILING = 0.9;

interface DueConcept {
  readonly conceptId: UUID;
  readonly deficit: number;
  readonly expectedPoints: number;
  readonly dependents: number;
  readonly priority: number;
}

export function buildDailyPlan(ctx: PlanContext): DailyPlan {
  const secondsPerItem = ctx.secondsPerItem ?? DEFAULT_SECONDS_PER_ITEM;
  const itemsPerMinute = 60 / secondsPerItem;
  const budgetItems = Math.max(1, Math.floor(ctx.dailyMinutes * itemsPerMinute));

  const due = collectDueConcepts(ctx);
  const frontier = learningFrontier(ctx.scope, ctx.graph, ctx.mastery, MASTERY_CEILING);
  const decayed = detectFoundationDecay(ctx.scope, ctx.graph, ctx.mastery, ctx.now);

  const split = allocationSplit(ctx, due.length, budgetItems);

  const blocks: PlanBlock[] = [];
  let usedItems = 0;

  // ── REPAIR first. Small, and it stops the bleeding. ──
  if (decayed.length > 0 && split.repairItems > 0) {
    const concepts = decayed.slice(0, Math.ceil(split.repairItems / 3)).map((d) => d.conceptId);
    if (concepts.length > 0) {
      const items = Math.min(split.repairItems, budgetItems - usedItems);
      usedItems += items;
      blocks.push({
        kind: 'repair',
        conceptIds: concepts,
        itemCount: items,
        estimatedMinutes: Math.round(items / itemsPerMinute),
        expectedPointGain: estimatePointGain(concepts, ctx, 0.35),
        rationale:
          concepts.length === 1
            ? 'A foundation underneath material you already know has weakened. Repairing it ' +
              'now prevents everything built on top from becoming unreliable.'
            : `${concepts.length} foundational concepts have weakened beneath material you ` +
              'already know. These are worth more than new material today.',
      });
    }
  }

  // ── MAINTAIN. The compounding engine. ──
  if (due.length > 0 && split.maintainItems > 0) {
    const items = Math.min(split.maintainItems, budgetItems - usedItems);
    if (items > 0) {
      const concepts = due.slice(0, Math.ceil(items / 3)).map((d) => d.conceptId);
      usedItems += items;
      blocks.push({
        kind: 'maintain',
        conceptIds: concepts,
        itemCount: items,
        estimatedMinutes: Math.round(items / itemsPerMinute),
        expectedPointGain: estimatePointGain(concepts, ctx, 0.15),
        rationale: maintenanceRationale(ctx, due.length, concepts.length),
      });
    }
  }

  // ── ADVANCE. Where the score comes from. ──
  const remaining = budgetItems - usedItems;
  if (frontier.length > 0 && remaining > 0) {
    const concepts = frontier
      .slice(0, Math.max(1, Math.ceil(remaining / 5)))
      .map((f) => f.conceptId);
    usedItems += remaining;
    blocks.push({
      kind: 'advance',
      conceptIds: concepts,
      itemCount: remaining,
      estimatedMinutes: Math.round(remaining / itemsPerMinute),
      expectedPointGain: estimatePointGain(concepts, ctx, 0.6),
      rationale: advanceRationale(ctx, concepts),
    });
  }

  const totalItems = blocks.reduce((acc, b) => acc + b.itemCount, 0);
  const totalMinutes = blocks.reduce((acc, b) => acc + b.estimatedMinutes, 0);
  const deferred = Math.max(0, due.length - Math.ceil(split.maintainItems / 3));
  const debtMinutes = Math.round(deferred * 3 * (secondsPerItem / 60));

  return {
    blocks,
    totalItems,
    totalMinutes,
    deferredCount: deferred,
    maintenanceDebtMinutes: debtMinutes,
    rationale: overallRationale(ctx, blocks, deferred),
  };
}

/** Concepts whose retrievability has fallen below their target. */
function collectDueConcepts(ctx: PlanContext): readonly DueConcept[] {
  const due: DueConcept[] = [];

  for (const conceptId of ctx.scope) {
    const state = ctx.mastery.get(conceptId);
    if (!state || state.lastReviewAt === null || state.stability <= 0) continue;
    if (state.mastery < 0.3) continue; // never really learned; that is ADVANCE work

    const pc = ctx.programConcepts.get(conceptId);
    const dependents = ctx.graph.dependentCount(conceptId);

    const retentionCtx: RetentionContext = {
      objective: ctx.objective,
      daysToTarget: ctx.daysToTarget,
      conceptExpectedPoints: pc?.expectedPoints ?? 0,
      totalPoints: ctx.totalPoints,
      dependentConceptCount: dependents,
    };

    const elapsed = (ctx.now.getTime() - state.lastReviewAt.getTime()) / 86_400_000;
    const currentR = retrievability(elapsed, state.stability);
    const target = targetRetention(retentionCtx);
    const deficit = target - currentR;
    if (deficit <= 0) continue;

    const expectedPoints = pc?.expectedPoints ?? 0;
    due.push({
      conceptId,
      deficit,
      expectedPoints,
      dependents,
      // Urgency × value × structural leverage.
      priority: deficit * (1 + expectedPoints / 10) * (1 + Math.log2(1 + dependents) / 4),
    });
  }

  return due.sort((a, b) => b.priority - a.priority);
}

interface Allocation {
  readonly maintainItems: number;
  readonly advanceItems: number;
  readonly repairItems: number;
}

/**
 * How to split the budget.
 *
 * Two forces move the ratio:
 *   - Approaching a target date shifts weight toward maintenance, because
 *     consolidating what you have beats starting something new you will not
 *     have time to stabilise.
 *   - Accumulated debt shifts weight toward maintenance regardless of date,
 *     because a learner who is behind on reviews is losing more than they gain.
 */
function allocationSplit(ctx: PlanContext, dueCount: number, budgetItems: number): Allocation {
  let maintainShare: number;

  if (ctx.objective === 'durable') {
    maintainShare = 0.5;
  } else if (ctx.daysToTarget === null) {
    maintainShare = 0.4;
  } else if (ctx.daysToTarget <= 7) {
    maintainShare = 0.85; // final week: consolidate, do not open new fronts
  } else if (ctx.daysToTarget <= 30) {
    maintainShare = 0.6;
  } else if (ctx.daysToTarget <= 90) {
    maintainShare = 0.45;
  } else {
    maintainShare = 0.3; // far out: build breadth
  }

  // Debt pressure. If far more is due than the budget can serve, escalate.
  const demandRatio = (dueCount * 3) / Math.max(budgetItems, 1);
  if (demandRatio > 1) {
    maintainShare = clamp(maintainShare + 0.15 * Math.min(demandRatio - 1, 2), 0, 0.9);
  }
  if (dueCount === 0) maintainShare = 0;

  const repairShare = 0.1;
  const maintainItems = Math.floor(budgetItems * maintainShare);
  const repairItems = Math.floor(budgetItems * repairShare);
  const advanceItems = Math.max(0, budgetItems - maintainItems - repairItems);

  return { maintainItems, advanceItems, repairItems };
}

function estimatePointGain(
  conceptIds: readonly UUID[],
  ctx: PlanContext,
  effectSize: number,
): number {
  let acc = 0;
  for (const id of conceptIds) {
    const pc = ctx.programConcepts.get(id);
    if (!pc) continue;
    const current = ctx.mastery.get(id)?.mastery ?? 0;
    acc += pc.expectedPoints * (1 - current) * effectSize;
  }
  return Math.round(acc * 10) / 10;
}

function maintenanceRationale(ctx: PlanContext, dueCount: number, shown: number): string {
  if (ctx.objective === 'durable') {
    return (
      `${dueCount} concepts are drifting below the retention level this qualification ` +
      'requires. Reviewing them today keeps them available years from now, which is the ' +
      'entire point of a professional credential.'
    );
  }
  if (ctx.daysToTarget !== null && ctx.daysToTarget <= 7) {
    return (
      `${dueCount} concepts need reinforcement before your assessment. With ${ctx.daysToTarget} ` +
      'days left, consolidating what you already know beats starting anything new.'
    );
  }
  return (
    `${dueCount} concepts are decaying; the ${shown} shown are the ones where forgetting ` +
    'costs you the most, weighted by exam value and by how much else depends on them.'
  );
}

function advanceRationale(ctx: PlanContext, conceptIds: readonly UUID[]): string {
  const gain = estimatePointGain(conceptIds, ctx, 0.6);
  if (gain > 0) {
    return (
      `New material where your foundations are already solid. Completing this block is ` +
      `worth roughly ${gain.toFixed(1)} points on your target assessment.`
    );
  }
  return 'New material where your prerequisites are already in place.';
}

function overallRationale(
  ctx: PlanContext,
  blocks: readonly PlanBlock[],
  deferred: number,
): string {
  if (blocks.length === 0) {
    return 'Nothing is due and nothing on your frontier is unlocked. Take the day.';
  }
  const parts: string[] = [];
  if (ctx.daysToTarget !== null) {
    parts.push(`${ctx.daysToTarget} days to your target date.`);
  }
  const totalGain = blocks.reduce((a, b) => a + b.expectedPointGain, 0);
  if (totalGain > 0) parts.push(`Today's plan is worth about ${totalGain.toFixed(1)} points.`);
  if (deferred > 0) {
    parts.push(
      `${deferred} concepts were deferred — consider a longer session or they will keep piling up.`,
    );
  }
  return parts.join(' ');
}
