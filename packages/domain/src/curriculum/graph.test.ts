import { describe, expect, it } from 'vitest';
import { ConceptGraph, CycleError } from './graph.js';
import {
  assessReadiness,
  detectFoundationDecay,
  learningFrontier,
  pathToConcept,
} from './readiness.js';
import {
  emptyMasteryState,
  type ConceptEdge,
  type ConceptNode,
  type MasteryState,
} from '../types.js';

const node = (id: string): ConceptNode => ({
  id,
  slug: id,
  name: id,
  domain: 'matematica',
  difficultyEst: null,
  medianTimeToMasteryMin: null,
});

const edge = (from: string, to: string, strength = 1): ConceptEdge => ({
  from,
  to,
  type: 'prerequisite',
  strength,
});

/** aritmetica -> algebra -> ecuaciones -> cuadraticas; factorizacion -> cuadraticas */
const chain = () =>
  ConceptGraph.build({
    nodes: ['aritmetica', 'algebra', 'ecuaciones', 'cuadraticas', 'factorizacion'].map(node),
    edges: [
      edge('aritmetica', 'algebra'),
      edge('algebra', 'ecuaciones'),
      edge('ecuaciones', 'cuadraticas'),
      edge('factorizacion', 'cuadraticas'),
    ],
  });

const masteryOf = (entries: Record<string, number>): ReadonlyMap<string, MasteryState> => {
  const map = new Map<string, MasteryState>();
  for (const [id, m] of Object.entries(entries)) {
    map.set(id, { ...emptyMasteryState(id), mastery: m, evidenceCount: 10 });
  }
  return map;
};

describe('ConceptGraph construction', () => {
  it('indexes nodes by id and slug', () => {
    const g = chain();
    expect(g.size).toBe(5);
    expect(g.node('algebra')?.name).toBe('algebra');
    expect(g.bySlug('algebra')?.id).toBe('algebra');
  });

  it('rejects duplicate ids and slugs', () => {
    expect(() => ConceptGraph.build({ nodes: [node('a'), node('a')], edges: [] })).toThrow(
      /duplicate/,
    );
  });

  it('rejects edges referencing unknown concepts', () => {
    expect(() => ConceptGraph.build({ nodes: [node('a')], edges: [edge('a', 'ghost')] })).toThrow(
      /unknown concept/,
    );
  });

  it('rejects self-edges', () => {
    expect(() => ConceptGraph.build({ nodes: [node('a')], edges: [edge('a', 'a')] })).toThrow(
      /self-edge/,
    );
  });

  it('detects a prerequisite cycle and names the concepts involved', () => {
    expect(() =>
      ConceptGraph.build({
        nodes: [node('a'), node('b'), node('c')],
        edges: [edge('a', 'b'), edge('b', 'c'), edge('c', 'a')],
      }),
    ).toThrow(CycleError);
  });

  it('permits cycles when explicitly unchecked, for linting tools', () => {
    expect(() =>
      ConceptGraph.buildUnchecked({
        nodes: [node('a'), node('b')],
        edges: [edge('a', 'b'), edge('b', 'a')],
      }),
    ).not.toThrow();
  });

  it('treats related edges as bidirectional and non-ordering', () => {
    const g = ConceptGraph.build({
      nodes: [node('a'), node('b')],
      edges: [{ from: 'a', to: 'b', type: 'related', strength: 0.5 }],
    });
    expect(g.related('a')).toHaveLength(1);
    expect(g.related('b')).toHaveLength(1);
    expect(g.prerequisites('b')).toHaveLength(0);
  });
});

describe('graph traversal', () => {
  it('reports direct prerequisites and dependents', () => {
    const g = chain();
    expect(
      g
        .prerequisites('cuadraticas')
        .map((e) => e.from)
        .sort(),
    ).toEqual(['ecuaciones', 'factorizacion']);
    expect(g.dependentCount('algebra')).toBe(1);
  });

  it('computes transitive prerequisites', () => {
    const g = chain();
    const prereqs = g.transitivePrerequisites('cuadraticas');
    expect(prereqs.has('aritmetica')).toBe(true);
    expect(prereqs.has('algebra')).toBe(true);
    expect(prereqs.has('cuadraticas')).toBe(false);
  });

  it('computes transitive dependents — the blast radius of forgetting', () => {
    const g = chain();
    const deps = g.transitiveDependents('aritmetica');
    expect(deps.has('cuadraticas')).toBe(true);
    expect(deps.size).toBe(3);
  });

  it('produces a topological order respecting every prerequisite', () => {
    const g = chain();
    const order = g.topologicalOrder();
    const position = new Map(order.map((id, i) => [id, i]));
    expect(position.get('aritmetica')!).toBeLessThan(position.get('algebra')!);
    expect(position.get('algebra')!).toBeLessThan(position.get('ecuaciones')!);
    expect(position.get('ecuaciones')!).toBeLessThan(position.get('cuadraticas')!);
    expect(position.get('factorizacion')!).toBeLessThan(position.get('cuadraticas')!);
  });

  it('is deterministic, so curriculum diffs show real changes only', () => {
    const g = chain();
    expect(g.topologicalOrder()).toEqual(g.topologicalOrder());
  });

  it('orders a subset independently of the rest of the graph', () => {
    const g = chain();
    const order = g.topologicalOrder(new Set(['algebra', 'ecuaciones']));
    expect(order).toEqual(['algebra', 'ecuaciones']);
  });
});

describe('assessReadiness', () => {
  it('treats a root concept as always ready', () => {
    const r = assessReadiness('aritmetica', chain(), masteryOf({}));
    expect(r.ready).toBe(true);
    expect(r.readiness).toBe(1);
  });

  it('blocks a concept whose strong prerequisites are unmet', () => {
    const r = assessReadiness(
      'cuadraticas',
      chain(),
      masteryOf({ ecuaciones: 0.2, factorizacion: 0.9 }),
    );
    expect(r.ready).toBe(false);
    expect(r.blockedBy.map((b) => b.conceptId)).toContain('ecuaciones');
  });

  it('unblocks once every prerequisite clears the threshold', () => {
    const r = assessReadiness(
      'cuadraticas',
      chain(),
      masteryOf({ ecuaciones: 0.8, factorizacion: 0.9 }),
    );
    expect(r.ready).toBe(true);
  });

  it('does not hard-block on a weak prerequisite link', () => {
    const g = ConceptGraph.build({
      nodes: [node('a'), node('b')],
      edges: [edge('a', 'b', 0.2)],
    });
    const r = assessReadiness('b', g, masteryOf({ a: 0.1 }));
    expect(r.ready).toBe(true);
    expect(r.readiness).toBeLessThan(0.5);
  });

  it('orders blockers so the most impactful comes first', () => {
    const g = ConceptGraph.build({
      nodes: [node('a'), node('b'), node('t')],
      edges: [edge('a', 't', 1.0), edge('b', 't', 0.6)],
    });
    const r = assessReadiness('t', g, masteryOf({ a: 0.1, b: 0.5 }));
    expect(r.blockedBy[0]!.conceptId).toBe('a');
  });
});

describe('learningFrontier', () => {
  it('returns only concepts that are unlocked and unmastered', () => {
    const g = chain();
    const scope = new Set(['aritmetica', 'algebra', 'ecuaciones', 'cuadraticas', 'factorizacion']);
    const frontier = learningFrontier(scope, g, masteryOf({ aritmetica: 0.95 }));
    const ids = frontier.map((f) => f.conceptId);

    expect(ids).toContain('algebra');
    expect(ids).toContain('factorizacion');
    expect(ids).not.toContain('aritmetica'); // already mastered
    expect(ids).not.toContain('cuadraticas'); // still blocked
  });

  it('prioritises concepts that unlock the most', () => {
    const g = chain();
    const scope = new Set(['aritmetica', 'factorizacion']);
    const frontier = learningFrontier(scope, g, masteryOf({}));
    expect(frontier[0]!.conceptId).toBe('aritmetica');
  });
});

describe('pathToConcept', () => {
  it('returns the ordered set of concepts needed to reach a target', () => {
    const path = pathToConcept('cuadraticas', chain(), masteryOf({}));
    expect(path).toContain('aritmetica');
    expect(path[path.length - 1]).toBe('cuadraticas');
    expect(path.indexOf('algebra')).toBeLessThan(path.indexOf('ecuaciones'));
  });

  it('skips concepts already mastered', () => {
    const path = pathToConcept(
      'cuadraticas',
      chain(),
      masteryOf({ aritmetica: 0.95, algebra: 0.95, ecuaciones: 0.95 }),
    );
    expect(path).not.toContain('aritmetica');
    expect(path).toContain('factorizacion');
    expect(path).toContain('cuadraticas');
  });

  it('returns just the target when everything beneath it is mastered', () => {
    const path = pathToConcept('algebra', chain(), masteryOf({ aritmetica: 0.99 }));
    expect(path).toEqual(['algebra']);
  });
});

describe('detectFoundationDecay', () => {
  it('finds a decayed foundation supporting engaged dependents', () => {
    const now = new Date('2026-07-27T00:00:00Z');
    const longAgo = new Date('2026-01-01T00:00:00Z');

    const mastery = new Map<string, MasteryState>([
      [
        'algebra',
        {
          ...emptyMasteryState('algebra'),
          mastery: 0.9,
          stability: 5,
          lastReviewAt: longAgo,
          evidenceCount: 30,
        },
      ],
      ['ecuaciones', { ...emptyMasteryState('ecuaciones'), mastery: 0.8, evidenceCount: 20 }],
    ]);

    const findings = detectFoundationDecay(
      new Set(['algebra', 'ecuaciones']),
      chain(),
      mastery,
      now,
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]!.conceptId).toBe('algebra');
    expect(findings[0]!.dependentsAtRisk).toBe(1);
    expect(findings[0]!.retrievability).toBeLessThan(0.35);
  });

  it('ignores decay in leaf concepts, which put nothing else at risk', () => {
    const now = new Date('2026-07-27T00:00:00Z');
    const mastery = new Map<string, MasteryState>([
      [
        'cuadraticas',
        {
          ...emptyMasteryState('cuadraticas'),
          mastery: 0.9,
          stability: 2,
          lastReviewAt: new Date('2026-01-01T00:00:00Z'),
          evidenceCount: 30,
        },
      ],
    ]);
    expect(detectFoundationDecay(new Set(['cuadraticas']), chain(), mastery, now)).toHaveLength(0);
  });

  it('ignores freshly reviewed foundations', () => {
    const now = new Date('2026-07-27T00:00:00Z');
    const mastery = new Map<string, MasteryState>([
      [
        'algebra',
        {
          ...emptyMasteryState('algebra'),
          mastery: 0.9,
          stability: 100,
          lastReviewAt: new Date('2026-07-26T00:00:00Z'),
          evidenceCount: 30,
        },
      ],
      ['ecuaciones', { ...emptyMasteryState('ecuaciones'), mastery: 0.8, evidenceCount: 20 }],
    ]);
    expect(
      detectFoundationDecay(new Set(['algebra', 'ecuaciones']), chain(), mastery, now),
    ).toHaveLength(0);
  });
});
