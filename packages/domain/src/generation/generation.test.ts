import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  AI_PROBATION_RESPONSES,
  assessGeneratorHealth,
  GENERATOR_MISKEY_CEILING,
  resolveTopicRequest,
  ROUTE_TO_EXISTING_THRESHOLD,
  validateGeneratedItem,
  type GeneratedItemRecord,
} from './quality-gate.js';
import {
  detectSplitCandidates,
  discoverMissingEdges,
  learnEdgeStrength,
  MIN_LEARNERS_FOR_EDGE_CLAIM,
  partitionProposals,
  type MasteryPair,
} from '../graph-evolution/edge-learning.js';
import type { ConceptEdge } from '../types.js';

const record = (over: Partial<GeneratedItemRecord> = {}): GeneratedItemRecord => ({
  itemId: 'i1',
  provenance: 'ai_generated',
  state: 'probationary',
  probationResponses: AI_PROBATION_RESPONSES,
  statistics: { pValue: 0.6, pointBiserial: 0.35, meanTimeMs: 40000, responseCount: 150 },
  irtParams: { a: 1.1, b: 0.2, c: 0.2, calibratedN: 250 },
  generatorRef: 'gen-v1',
  createdAt: new Date('2026-07-01'),
  ...over,
});

describe('generated content quality gate', () => {
  it('serves probationary items but gives them ZERO evidential weight', () => {
    // The key design decision: we cannot validate without serving, and cannot
    // afford an unvalidated item to move a mastery estimate.
    const verdict = validateGeneratedItem(record({ probationResponses: 30 }));
    expect(verdict.state).toBe('probationary');
    expect(verdict.evidenceWeight).toBe(0);
  });

  it('validates a generated item that earns it', () => {
    const verdict = validateGeneratedItem(record());
    expect(verdict.state).toBe('validated');
    expect(verdict.provenance).toBe('ai_generated_validated');
    expect(verdict.evidenceWeight).toBe(1);
  });

  it('rejects a miskeyed generated item — the most damaging defect', () => {
    const verdict = validateGeneratedItem(
      record({
        statistics: { pValue: 0.4, pointBiserial: -0.3, meanTimeMs: 40000, responseCount: 150 },
      }),
    );
    expect(verdict.state).toBe('rejected');
    expect(verdict.suspectedMiskey).toBe(true);
    expect(verdict.reasons[0]).toContain('answer key is wrong');
  });

  it('holds generated content to a stricter bar than human content', () => {
    // A model produces thousands of items and stakes no reputation, so the
    // evidential bar carries the weight reputation otherwise would.
    const marginal = {
      pValue: 0.6,
      pointBiserial: 0.17,
      meanTimeMs: 40000,
      responseCount: 150,
    };
    expect(validateGeneratedItem(record({ statistics: marginal })).state).toBe('rejected');
    expect(
      validateGeneratedItem(record({ provenance: 'human_authored', statistics: marginal })).state,
    ).toBe('validated');
  });

  it('exempts human-authored and official content from probation', () => {
    for (const provenance of ['human_authored', 'official_source'] as const) {
      const verdict = validateGeneratedItem(record({ provenance, probationResponses: 0 }));
      expect(verdict.state).toBe('validated');
      expect(verdict.evidenceWeight).toBe(1);
    }
  });

  it('rejects trivial and impossible generated items', () => {
    expect(
      validateGeneratedItem(
        record({
          statistics: { pValue: 0.97, pointBiserial: 0.3, meanTimeMs: 1000, responseCount: 150 },
        }),
      ).state,
    ).toBe('rejected');

    expect(
      validateGeneratedItem(
        record({
          statistics: { pValue: 0.05, pointBiserial: 0.3, meanTimeMs: 90000, responseCount: 150 },
        }),
      ).state,
    ).toBe('rejected');
  });

  it('never grants weight to anything not validated', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 500 }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: -1, max: 1, noNaN: true }),
        (responses, pValue, pointBiserial) => {
          const verdict = validateGeneratedItem(
            record({
              probationResponses: responses,
              statistics: { pValue, pointBiserial, meanTimeMs: 40000, responseCount: responses },
            }),
          );
          if (verdict.state !== 'validated') expect(verdict.evidenceWeight).toBe(0);
        },
      ),
    );
  });
});

describe('generator health', () => {
  const health = (over = {}) => ({
    generatorRef: 'gen-v1',
    itemsGenerated: 100,
    itemsValidated: 90,
    itemsRejected: 10,
    miskeyCount: 1,
    ...over,
  });

  it('withholds judgement on a small sample', () => {
    expect(assessGeneratorHealth(health({ itemsValidated: 5, itemsRejected: 2 })).healthy).toBe(
      true,
    );
  });

  it('recalls EVERYTHING when the miskey rate is systematic', () => {
    // The dangerous case is correlated failure, which per-item statistics
    // cannot see. Items that individually passed are recalled too.
    const verdict = assessGeneratorHealth(
      health({ itemsValidated: 80, itemsRejected: 20, miskeyCount: 15 }),
    );
    expect(verdict.recallAll).toBe(true);
    expect(verdict.rationale).toContain('systematic fault');
    expect(verdict.rationale).toContain('including those that individually passed');
  });

  it('suspends a generator with a high rejection rate without recalling validated work', () => {
    const verdict = assessGeneratorHealth(
      health({ itemsValidated: 60, itemsRejected: 40, miskeyCount: 1 }),
    );
    expect(verdict.healthy).toBe(false);
    expect(verdict.recallAll).toBe(false);
  });

  it('passes a healthy generator', () => {
    expect(assessGeneratorHealth(health()).healthy).toBe(true);
  });

  it('holds miskeys to a far lower ceiling than ordinary rejections', () => {
    expect(GENERATOR_MISKEY_CEILING).toBeLessThan(0.1);
  });
});

describe('topic request resolution', () => {
  const request = (over = {}) => ({
    rawQuery: 'quantum entanglement basics',
    nearestConcepts: [] as { conceptId: string; slug: string; similarity: number }[],
    requestedBy: 'u1',
    ...over,
  });

  it('routes to existing content rather than generating a near-duplicate', () => {
    // A duplicate splits response data so BOTH nodes stay under-calibrated.
    const resolution = resolveTopicRequest(
      request({
        nearestConcepts: [{ conceptId: 'c1', slug: 'entrelazamiento', similarity: 0.93 }],
      }),
    );
    expect(resolution.kind).toBe('route_to_existing');
    if (resolution.kind === 'route_to_existing') {
      expect(resolution.rationale).toContain('under-calibrated');
    }
  });

  it('generates when nothing close enough exists', () => {
    const resolution = resolveTopicRequest(
      request({ nearestConcepts: [{ conceptId: 'c1', slug: 'algebra', similarity: 0.3 }] }),
    );
    expect(resolution.kind).toBe('generate');
  });

  it('generates when the graph is empty', () => {
    expect(resolveTopicRequest(request()).kind).toBe('generate');
  });

  it('declines queries too short or too broad to be one concept', () => {
    expect(resolveTopicRequest(request({ rawQuery: 'x' })).kind).toBe('decline');
    expect(resolveTopicRequest(request({ rawQuery: 'a'.repeat(400) })).kind).toBe('decline');
  });

  it('routes at exactly the threshold', () => {
    const resolution = resolveTopicRequest(
      request({
        nearestConcepts: [{ conceptId: 'c1', slug: 's', similarity: ROUTE_TO_EXISTING_THRESHOLD }],
      }),
    );
    expect(resolution.kind).toBe('route_to_existing');
  });
});

describe('graph evolution — edge learning', () => {
  const edge = (strength: number): ConceptEdge => ({
    from: 'a',
    to: 'b',
    type: 'prerequisite',
    strength,
  });

  const pairs = (
    n: number,
    fn: (i: number) => { masteryA: number; masteryB: number },
  ): MasteryPair[] =>
    Array.from({ length: n }, (_, i) => ({
      userId: `u${i}`,
      orderingDays: 5,
      ...fn(i),
    }));

  it('withholds any claim below the minimum sample', () => {
    expect(
      learnEdgeStrength(
        edge(0.5),
        pairs(50, () => ({ masteryA: 0.5, masteryB: 0.5 })),
      ),
    ).toBeNull();
  });

  it('proposes removing a prerequisite that gates nothing', () => {
    // Learners weak on A master B anyway — the gate is holding people back
    // from material they are ready for.
    const independent = pairs(300, (i) => ({
      masteryA: i % 2 === 0 ? 0.2 : 0.9,
      masteryB: 0.85,
    }));
    const proposal = learnEdgeStrength(edge(0.9), independent);
    expect(proposal?.kind).toBe('remove_edge');
    expect(proposal?.rationale).toContain('holding learners back');
  });

  it('discounts correlation when learners master the dependent concept anyway', () => {
    // Correlation is genuinely high (r ≈ 0.73), but 40% of learners weak on the
    // "prerequisite" mastered the dependent concept regardless. Correlation
    // alone would endorse this edge; the asymmetry test catches it.
    const notGating = pairs(300, (i) => {
      const bucket = i % 10;
      if (bucket < 5) return { masteryA: 0.9, masteryB: 0.9 };
      if (bucket < 7) return { masteryA: 0.2, masteryB: 0.8 };
      return { masteryA: 0.2, masteryB: 0.1 };
    });
    const proposal = learnEdgeStrength(edge(0.5), notGating);
    expect(proposal?.rationale).toContain('co-study rather than dependency');
  });

  it('discounts correlation when the two concepts move as one unit', () => {
    // Perfect lockstep. A genuine prerequisite has learners who have mastered it
    // and NOT YET reached the dependent concept; here nobody does, which means
    // these are duplicates rather than a gate.
    const lockstep = pairs(300, (i) => {
      const level = (i % 10) / 10;
      return { masteryA: level, masteryB: level };
    });
    const proposal = learnEdgeStrength(edge(0.5), lockstep);
    expect(proposal?.rationale).toContain('move as a single unit');
    expect(proposal?.rationale).toContain('consider merging');
  });

  it('moves strength gradually rather than jumping', () => {
    // Graph edits ripple into every learner's path.
    const strong = pairs(400, (i) => ({
      masteryA: i < 200 ? 0.1 : 0.9,
      masteryB: i < 200 ? 0.1 : 0.9,
    }));
    const proposal = learnEdgeStrength(edge(0.1), strong);
    if (proposal && proposal.newStrength !== null) {
      expect(Math.abs(proposal.newStrength - 0.1)).toBeLessThanOrEqual(0.26);
    }
  });

  it('discovers an undocumented dependency', () => {
    const candidates = new Map([
      [
        'x->y',
        {
          from: 'x',
          to: 'y',
          pairs: pairs(400, (i) => ({
            masteryA: i < 200 ? 0.15 : 0.9,
            masteryB: i < 200 ? 0.1 : 0.88,
          })),
        },
      ],
    ]);
    const proposals = discoverMissingEdges(candidates, []);
    expect(proposals).toHaveLength(1);
    expect(proposals[0]!.kind).toBe('add_edge');
    expect(proposals[0]!.rationale).toContain('Nobody authored this edge');
  });

  it('never proposes an edge that would create a cycle', () => {
    const candidates = new Map([
      [
        'x->y',
        {
          from: 'x',
          to: 'y',
          pairs: pairs(400, (i) => ({
            masteryA: i < 200 ? 0.15 : 0.9,
            masteryB: i < 200 ? 0.1 : 0.88,
          })),
        },
      ],
    ]);
    const existing: ConceptEdge[] = [{ from: 'y', to: 'x', type: 'prerequisite', strength: 0.8 }];
    expect(discoverMissingEdges(candidates, existing)).toHaveLength(0);
  });

  it('detects a concept that should be split', () => {
    // Bimodal difficulty: two skills wearing one label.
    const items = [
      ...Array.from({ length: 15 }, (_, i) => ({
        itemId: `easy${i}`,
        difficulty: -1.5 + (i % 3) * 0.1,
        responseCount: 100,
      })),
      ...Array.from({ length: 15 }, (_, i) => ({
        itemId: `hard${i}`,
        difficulty: 1.6 + (i % 3) * 0.1,
        responseCount: 100,
      })),
    ];
    const proposal = detectSplitCandidates('c1', items);
    expect(proposal?.kind).toBe('split_concept');
    expect(proposal?.rationale).toContain('two distinct skills');
  });

  it('does not propose splitting a coherent concept', () => {
    const items = Array.from({ length: 30 }, (_, i) => ({
      itemId: `i${i}`,
      difficulty: (i % 5) * 0.1,
      responseCount: 100,
    }));
    expect(detectSplitCandidates('c1', items)).toBeNull();
  });

  it('sends every structural change to a human and auto-applies only strength tweaks', () => {
    const proposals = [
      {
        kind: 'strengthen_edge' as const,
        fromConcept: 'a',
        toConcept: 'b',
        newStrength: 0.7,
        currentStrength: 0.5,
        evidence: 0.7,
        sampleSize: 500,
        confidence: 0.8,
        rationale: '',
      },
      {
        kind: 'add_edge' as const,
        fromConcept: 'c',
        toConcept: 'd',
        newStrength: 0.6,
        currentStrength: null,
        evidence: 0.7,
        sampleSize: 500,
        confidence: 0.9,
        rationale: '',
      },
      {
        kind: 'split_concept' as const,
        fromConcept: 'e',
        toConcept: null,
        newStrength: null,
        currentStrength: null,
        evidence: 2,
        sampleSize: 100,
        confidence: 0.9,
        rationale: '',
      },
    ];

    const { autoApply, humanReview } = partitionProposals(proposals);
    expect(autoApply).toHaveLength(1);
    expect(autoApply[0]!.kind).toBe('strengthen_edge');
    expect(humanReview.map((p) => p.kind)).toEqual(['add_edge', 'split_concept']);
  });

  it('does not auto-apply a low-confidence strength change', () => {
    const { autoApply } = partitionProposals([
      {
        kind: 'weaken_edge',
        fromConcept: 'a',
        toConcept: 'b',
        newStrength: 0.3,
        currentStrength: 0.5,
        evidence: 0.3,
        sampleSize: MIN_LEARNERS_FOR_EDGE_CLAIM,
        confidence: 0.2,
        rationale: '',
      },
    ]);
    expect(autoApply).toHaveLength(0);
  });
});
