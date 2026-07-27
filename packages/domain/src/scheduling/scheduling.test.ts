import { describe, expect, it } from 'vitest';
import { Rng } from '../math/random.js';
import { ConceptGraph } from '../curriculum/graph.js';
import {
  buildSessionQueue,
  scoreCandidate,
  selectNextItem,
  TARGET_SUCCESS_PROBABILITY,
  type CandidateItem,
  type SelectionContext,
} from './item-selection.js';
import { buildDailyPlan, type PlanContext } from './daily-plan.js';
import {
  emptyMasteryState,
  type ConceptEdge,
  type ConceptNode,
  type MasteryState,
  type ProgramConcept,
} from '../types.js';

const node = (id: string): ConceptNode => ({
  id,
  slug: id,
  name: id,
  domain: 'matematica',
  difficultyEst: null,
  medianTimeToMasteryMin: null,
});
const edge = (from: string, to: string): ConceptEdge => ({
  from,
  to,
  type: 'prerequisite',
  strength: 1,
});

const graph = ConceptGraph.build({
  nodes: ['base', 'mid', 'top'].map(node),
  edges: [edge('base', 'mid'), edge('mid', 'top')],
});

const pc = (id: string, expectedPoints: number): ProgramConcept => ({
  conceptId: id,
  subject: 'matematica',
  topic: null,
  examFrequency: 5,
  expectedPoints,
});

const programConcepts = new Map<string, ProgramConcept>([
  ['base', pc('base', 8)],
  ['mid', pc('mid', 6)],
  ['top', pc('top', 4)],
]);

const item = (id: string, conceptId: string, b: number, over: Partial<CandidateItem> = {}): CandidateItem => ({
  id,
  conceptId,
  params: { a: 1.2, b, c: 0.2, calibratedN: 500 },
  exposureCount: 0,
  meanTimeMs: 45_000,
  ...over,
});

const ctx = (over: Partial<SelectionContext> = {}): SelectionContext => ({
  theta: 0,
  mastery: new Map(),
  graph,
  programConcepts,
  retention: { objective: 'exam_peak', daysToTarget: 60, safetyCritical: false },
  totalPoints: 200,
  lastConceptId: null,
  excludeItemIds: new Set(),
  now: new Date('2026-07-27T00:00:00Z'),
  rng: new Rng(42),
  ...over,
});

describe('scoreCandidate', () => {
  it('refuses items whose prerequisites are unmet', () => {
    // 'top' requires 'mid', which requires 'base'. Nothing is mastered.
    expect(scoreCandidate(item('i1', 'top', 0), ctx())).toBeNull();
  });

  it('admits items once prerequisites are satisfied', () => {
    const mastery = new Map<string, MasteryState>([
      ['base', { ...emptyMasteryState('base'), mastery: 0.9, evidenceCount: 20 }],
      ['mid', { ...emptyMasteryState('mid'), mastery: 0.9, evidenceCount: 20 }],
    ]);
    expect(scoreCandidate(item('i1', 'top', 0), ctx({ mastery }))).not.toBeNull();
  });

  it('prefers items near the desirable-difficulty sweet spot', () => {
    const justRight = scoreCandidate(item('a', 'base', -1.1), ctx())!;
    const tooHard = scoreCandidate(item('b', 'base', 3.5), ctx())!;
    const tooEasy = scoreCandidate(item('c', 'base', -5), ctx())!;

    expect(justRight.breakdown.pCorrect).toBeGreaterThan(0.7);
    expect(justRight.breakdown.pCorrect).toBeLessThan(0.87);
    expect(justRight.breakdown.desirableDifficulty).toBeGreaterThan(
      tooHard.breakdown.desirableDifficulty,
    );
    expect(justRight.breakdown.desirableDifficulty).toBeGreaterThan(
      tooEasy.breakdown.desirableDifficulty,
    );
  });

  it('penalises repeating the same concept, to force interleaving', () => {
    const blocked = scoreCandidate(item('a', 'base', 0), ctx({ lastConceptId: 'base' }))!;
    const mixed = scoreCandidate(item('a', 'base', 0), ctx({ lastConceptId: 'mid' }))!;
    expect(blocked.breakdown.interleaveFactor).toBe(0.5);
    expect(blocked.score).toBeLessThan(mixed.score);
  });

  it('penalises over-exposed items', () => {
    const fresh = scoreCandidate(item('a', 'base', 0, { exposureCount: 0 }), ctx())!;
    const burned = scoreCandidate(item('b', 'base', 0, { exposureCount: 200_000 }), ctx())!;
    expect(burned.breakdown.exposurePenalty).toBeGreaterThan(fresh.breakdown.exposurePenalty);
    expect(burned.score).toBeLessThan(fresh.score);
  });

  it('raises urgency for concepts whose retention has decayed', () => {
    const decayed = new Map<string, MasteryState>([
      [
        'base',
        {
          ...emptyMasteryState('base'),
          mastery: 0.9,
          stability: 3,
          lastReviewAt: new Date('2026-05-01T00:00:00Z'),
          evidenceCount: 20,
        },
      ],
    ]);
    const scored = scoreCandidate(item('a', 'base', 0), ctx({ mastery: decayed }))!;
    expect(scored.breakdown.reviewUrgency).toBeGreaterThan(0.5);
  });

  it('drops negligible leaf concepts under exam_peak but keeps them under durable', () => {
    // Must be a leaf: a concept with dependents is always maintained, however
    // little it is worth on the exam, because everything above it rests on it.
    const leafGraph = ConceptGraph.build({ nodes: [node('leaf')], edges: [] });
    const trivial = new Map<string, ProgramConcept>([['leaf', pc('leaf', 0.05)]]);

    const examCtx = ctx({ graph: leafGraph, programConcepts: trivial, totalPoints: 5000 });
    const durableCtx = ctx({
      graph: leafGraph,
      programConcepts: trivial,
      totalPoints: 5000,
      retention: { objective: 'durable', daysToTarget: null, safetyCritical: false },
    });

    expect(scoreCandidate(item('a', 'leaf', 0), examCtx)).toBeNull();
    expect(scoreCandidate(item('a', 'leaf', 0), durableCtx)).not.toBeNull();
  });

  it('keeps a low-value concept that others depend on', () => {
    const trivial = new Map<string, ProgramConcept>([['base', pc('base', 0.05)]]);
    const examCtx = ctx({ programConcepts: trivial, totalPoints: 5000 });
    expect(scoreCandidate(item('a', 'base', 0), examCtx)).not.toBeNull();
  });

  it('exposes a full breakdown so any selection can be audited', () => {
    const scored = scoreCandidate(item('a', 'base', 0), ctx())!;
    expect(scored.breakdown).toHaveProperty('desirableDifficulty');
    expect(scored.breakdown).toHaveProperty('information');
    expect(scored.breakdown).toHaveProperty('reviewUrgency');
    expect(scored.breakdown).toHaveProperty('curricularValue');
    expect(scored.breakdown).toHaveProperty('exposurePenalty');
  });
});

describe('selectNextItem', () => {
  const bank = [
    item('a', 'base', -1),
    item('b', 'base', 0),
    item('c', 'base', 1),
    item('d', 'mid', 0),
  ];

  it('returns null when nothing is eligible', () => {
    expect(selectNextItem([item('x', 'top', 0)], ctx())).toBeNull();
  });

  it('never returns an excluded item', () => {
    const excluded = new Set(['a', 'b', 'c', 'd']);
    expect(selectNextItem(bank, ctx({ excludeItemIds: excluded }))).toBeNull();
  });

  it('is reproducible for the same seed', () => {
    const first = selectNextItem(bank, ctx({ rng: new Rng(7) }));
    const second = selectNextItem(bank, ctx({ rng: new Rng(7) }));
    expect(first?.item.id).toBe(second?.item.id);
  });

  it('varies across learners, so a cohort does not see one shared sequence', () => {
    const picks = new Set<string>();
    for (let seed = 0; seed < 40; seed++) {
      const chosen = selectNextItem(bank, ctx({ rng: new Rng(seed) }));
      if (chosen) picks.add(chosen.item.id);
    }
    expect(picks.size).toBeGreaterThan(1);
  });

  it('biases strongly toward high-scoring candidates', () => {
    // 'b' sits at the sweet spot for theta=0; it should dominate the sample.
    const counts = new Map<string, number>();
    for (let seed = 0; seed < 400; seed++) {
      const chosen = selectNextItem(bank, ctx({ rng: new Rng(seed) }));
      if (chosen) counts.set(chosen.item.id, (counts.get(chosen.item.id) ?? 0) + 1);
    }
    const top = [...counts.entries()].sort((x, y) => y[1] - x[1])[0]!;
    expect(top[1] / 400).toBeGreaterThan(0.3);
  });
});

describe('buildSessionQueue', () => {
  const bank = Array.from({ length: 30 }, (_, i) =>
    item(`i${i}`, i % 2 === 0 ? 'base' : 'mid', -2 + (4 * i) / 29),
  );

  it('produces a queue of the requested length', () => {
    expect(buildSessionQueue(bank, ctx(), 10)).toHaveLength(10);
  });

  it('never repeats an item within a session', () => {
    const queue = buildSessionQueue(bank, ctx(), 20);
    expect(new Set(queue.map((q) => q.item.id)).size).toBe(queue.length);
  });

  it('stops early when the eligible pool is exhausted', () => {
    const tiny = [item('a', 'base', 0), item('b', 'base', 0)];
    expect(buildSessionQueue(tiny, ctx(), 10)).toHaveLength(2);
  });

  it('interleaves concepts rather than blocking them', () => {
    // 'mid' is only eligible once 'base' is mastered — without this the whole
    // bank collapses to one concept and there is nothing to interleave.
    const unlocked = new Map<string, MasteryState>([
      ['base', { ...emptyMasteryState('base'), mastery: 0.9, evidenceCount: 30 }],
    ]);
    const queue = buildSessionQueue(bank, ctx({ mastery: unlocked }), 16);

    const concepts = new Set(queue.map((q) => q.item.conceptId));
    expect(concepts.size).toBeGreaterThan(1);

    let consecutiveRepeats = 0;
    for (let i = 1; i < queue.length; i++) {
      if (queue[i]!.item.conceptId === queue[i - 1]!.item.conceptId) consecutiveRepeats++;
    }
    expect(consecutiveRepeats).toBeLessThan(queue.length * 0.7);
  });

  it('rejects a non-positive length', () => {
    expect(() => buildSessionQueue(bank, ctx(), 0)).toThrow(RangeError);
  });
});

describe('buildDailyPlan', () => {
  const scope = new Set(['base', 'mid', 'top']);

  const planCtx = (over: Partial<PlanContext> = {}): PlanContext => ({
    scope,
    graph,
    mastery: new Map(),
    programConcepts,
    objective: 'exam_peak',
    daysToTarget: 60,
    totalPoints: 200,
    dailyMinutes: 45,
    now: new Date('2026-07-27T00:00:00Z'),
    ...over,
  });

  it('fills the budget with new material for a fresh learner', () => {
    const plan = buildDailyPlan(planCtx());
    expect(plan.blocks.some((b) => b.kind === 'advance')).toBe(true);
    expect(plan.totalMinutes).toBeGreaterThan(0);
    expect(plan.totalMinutes).toBeLessThanOrEqual(50);
  });

  it('shifts toward consolidation in the final week before an exam', () => {
    const decayed = new Map<string, MasteryState>([
      [
        'base',
        {
          ...emptyMasteryState('base'),
          mastery: 0.8,
          stability: 4,
          lastReviewAt: new Date('2026-07-01T00:00:00Z'),
          evidenceCount: 30,
        },
      ],
    ]);

    const farOut = buildDailyPlan(planCtx({ mastery: decayed, daysToTarget: 200 }));
    const finalWeek = buildDailyPlan(planCtx({ mastery: decayed, daysToTarget: 5 }));

    const maintainShare = (p: typeof farOut) => {
      const m = p.blocks.find((b) => b.kind === 'maintain')?.itemCount ?? 0;
      return p.totalItems > 0 ? m / p.totalItems : 0;
    };
    expect(maintainShare(finalWeek)).toBeGreaterThan(maintainShare(farOut));
  });

  it('surfaces a repair block when a foundation has rotted', () => {
    const mastery = new Map<string, MasteryState>([
      [
        'base',
        {
          ...emptyMasteryState('base'),
          mastery: 0.85,
          stability: 3,
          lastReviewAt: new Date('2026-02-01T00:00:00Z'),
          evidenceCount: 30,
        },
      ],
      ['mid', { ...emptyMasteryState('mid'), mastery: 0.75, evidenceCount: 20 }],
    ]);
    const plan = buildDailyPlan(planCtx({ mastery }));
    expect(plan.blocks.some((b) => b.kind === 'repair')).toBe(true);
  });

  it('explains every block, because opacity destroys adherence', () => {
    const plan = buildDailyPlan(planCtx());
    for (const block of plan.blocks) {
      expect(block.rationale.length).toBeGreaterThan(20);
    }
    expect(plan.rationale.length).toBeGreaterThan(10);
  });

  it('respects the learner time budget', () => {
    const short = buildDailyPlan(planCtx({ dailyMinutes: 10 }));
    const long = buildDailyPlan(planCtx({ dailyMinutes: 120 }));
    expect(short.totalItems).toBeLessThan(long.totalItems);
    expect(short.totalMinutes).toBeLessThanOrEqual(15);
  });

  it('reports maintenance debt when the budget cannot cover what is due', () => {
    const many = new Map<string, MasteryState>();
    const bigScope = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const id = `c${i}`;
      bigScope.add(id);
      many.set(id, {
        ...emptyMasteryState(id),
        mastery: 0.8,
        stability: 2,
        lastReviewAt: new Date('2026-01-01T00:00:00Z'),
        evidenceCount: 20,
      });
    }
    const bigGraph = ConceptGraph.build({
      nodes: [...bigScope].map(node),
      edges: [],
    });
    const bigProgram = new Map([...bigScope].map((id) => [id, pc(id, 5)]));

    const plan = buildDailyPlan(
      planCtx({
        scope: bigScope,
        graph: bigGraph,
        mastery: many,
        programConcepts: bigProgram,
        dailyMinutes: 10,
      }),
    );
    expect(plan.deferredCount).toBeGreaterThan(0);
    expect(plan.maintenanceDebtMinutes).toBeGreaterThan(0);
    expect(plan.rationale).toContain('deferred');
  });

  it('uses a balanced split under the durable objective', () => {
    const mastery = new Map<string, MasteryState>([
      [
        'base',
        {
          ...emptyMasteryState('base'),
          mastery: 0.9,
          stability: 10,
          lastReviewAt: new Date('2026-06-01T00:00:00Z'),
          evidenceCount: 40,
        },
      ],
    ]);
    const plan = buildDailyPlan(
      planCtx({ mastery, objective: 'durable', daysToTarget: null }),
    );
    expect(plan.blocks.some((b) => b.kind === 'maintain')).toBe(true);
    expect(plan.rationale).not.toContain('days to your target');
  });
});

describe('selection constants', () => {
  it('targets a success rate consistent with the five-option format', () => {
    // ~85% genuine success, of which ~20% of the remainder would be guessed.
    expect(TARGET_SUCCESS_PROBABILITY).toBeGreaterThan(0.7);
    expect(TARGET_SUCCESS_PROBABILITY).toBeLessThan(0.85);
  });
});
