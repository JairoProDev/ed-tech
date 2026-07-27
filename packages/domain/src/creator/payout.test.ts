import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  computePayout,
  distributePool,
  MAX_VALUE_ADDED_MULTIPLIER,
  RATE_PER_COMPLETION_MINOR,
  valueAddedMultiplier,
  type ExplanationPeriodStats,
} from './payout.js';
import {
  assignExplanation,
  estimateValueAdded,
  masteryStratum,
  MIN_SAMPLE_FOR_INFERENCE,
  rankByEstimatedEffect,
  type AssignmentOutcome,
  type ExplanationCandidate,
} from './value-added.js';

const stats = (over: Partial<ExplanationPeriodStats> = {}): ExplanationPeriodStats => ({
  explanationId: 'exp-1',
  completions: 1000,
  valueAdded: null,
  valueAddedSe: null,
  vaSampleSize: 0,
  tipsMinor: 0n,
  ...over,
});

describe('valueAddedMultiplier', () => {
  it('pays no bonus without a causal estimate', () => {
    expect(valueAddedMultiplier(null, null, 500)).toBe(0);
  });

  it('pays no bonus below the inference threshold, however good the estimate looks', () => {
    expect(valueAddedMultiplier(0.5, 0.01, MIN_SAMPLE_FOR_INFERENCE - 1)).toBe(0);
  });

  it('pays no bonus when the effect is indistinguishable from zero', () => {
    // Large point estimate, larger standard error: not distinguishable.
    expect(valueAddedMultiplier(0.2, 0.25, 500)).toBe(0);
  });

  it('pays a bonus when the conservative bound is positive', () => {
    expect(valueAddedMultiplier(0.2, 0.02, 500)).toBeGreaterThan(1);
  });

  it('prefers a precise modest effect over a noisy large one', () => {
    const precise = valueAddedMultiplier(0.18, 0.03, 800);
    const noisy = valueAddedMultiplier(0.3, 0.28, 800);
    expect(precise).toBeGreaterThan(noisy);
  });

  it('never exceeds the declared maximum', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 100, noNaN: true }),
        fc.double({ min: 0, max: 10, noNaN: true }),
        fc.integer({ min: 0, max: 100000 }),
        (va, se, n) => {
          const m = valueAddedMultiplier(va, se, n);
          expect(m).toBeGreaterThanOrEqual(0);
          expect(m).toBeLessThanOrEqual(MAX_VALUE_ADDED_MULTIPLIER);
        },
      ),
    );
  });

  it('rejects an infinite standard error', () => {
    expect(valueAddedMultiplier(0.5, Number.POSITIVE_INFINITY, 1000)).toBe(0);
  });
});

describe('computePayout', () => {
  it('computes base pay from completions alone when no causal data exists', () => {
    const s = computePayout({
      creatorId: 'c1',
      periodStart: new Date('2026-07-01'),
      periodEnd: new Date('2026-07-31'),
      explanations: [stats({ completions: 500 })],
    });
    expect(s.baseMinor).toBe(500n * RATE_PER_COMPLETION_MINOR);
    expect(s.valueAddedBonusMinor).toBe(0n);
    expect(s.totalMinor).toBe(s.baseMinor);
  });

  it('pays a genuinely effective creator several times a mediocre one at equal reach', () => {
    const reach = 10_000;
    const excellent = computePayout({
      creatorId: 'good',
      periodStart: new Date('2026-07-01'),
      periodEnd: new Date('2026-07-31'),
      explanations: [
        stats({ completions: reach, valueAdded: 0.25, valueAddedSe: 0.02, vaSampleSize: 900 }),
      ],
    });
    const mediocre = computePayout({
      creatorId: 'meh',
      periodStart: new Date('2026-07-01'),
      periodEnd: new Date('2026-07-31'),
      explanations: [
        stats({ completions: reach, valueAdded: 0.005, valueAddedSe: 0.02, vaSampleSize: 900 }),
      ],
    });

    expect(excellent.totalMinor).toBeGreaterThan(mediocre.totalMinor * 3n);
  });

  it('passes 85% of tips through to the creator', () => {
    const s = computePayout({
      creatorId: 'c1',
      periodStart: new Date('2026-07-01'),
      periodEnd: new Date('2026-07-31'),
      explanations: [stats({ completions: 0, tipsMinor: 10_000n })],
    });
    expect(s.tipsMinor).toBe(8500n);
  });

  it('explains every line in terms a creator can audit', () => {
    const s = computePayout({
      creatorId: 'c1',
      periodStart: new Date('2026-07-01'),
      periodEnd: new Date('2026-07-31'),
      explanations: [stats({ vaSampleSize: 10 })],
    });
    const line = s.lines[0]!;
    expect(line.explanation).toContain('10');
    expect(line.explanation).toContain(String(MIN_SAMPLE_FOR_INFERENCE));
  });

  it('never produces a negative total', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            completions: fc.integer({ min: 0, max: 100000 }),
            valueAdded: fc.option(fc.double({ min: -1, max: 1, noNaN: true }), { nil: null }),
            valueAddedSe: fc.option(fc.double({ min: 0, max: 1, noNaN: true }), { nil: null }),
            vaSampleSize: fc.integer({ min: 0, max: 10000 }),
            tips: fc.integer({ min: 0, max: 1000000 }),
          }),
          { maxLength: 20 },
        ),
        (rows) => {
          const s = computePayout({
            creatorId: 'c',
            periodStart: new Date('2026-01-01'),
            periodEnd: new Date('2026-01-31'),
            explanations: rows.map((r, i) =>
              stats({
                explanationId: `e${i}`,
                completions: r.completions,
                valueAdded: r.valueAdded,
                valueAddedSe: r.valueAddedSe,
                vaSampleSize: r.vaSampleSize,
                tipsMinor: BigInt(r.tips),
              }),
            ),
          });
          expect(s.totalMinor).toBeGreaterThanOrEqual(0n);
        },
      ),
    );
  });

  it('keeps the statement total equal to the sum of its lines', () => {
    const s = computePayout({
      creatorId: 'c1',
      periodStart: new Date('2026-07-01'),
      periodEnd: new Date('2026-07-31'),
      explanations: [
        stats({ explanationId: 'a', completions: 300, tipsMinor: 500n }),
        stats({
          explanationId: 'b',
          completions: 900,
          valueAdded: 0.1,
          valueAddedSe: 0.01,
          vaSampleSize: 400,
        }),
      ],
    });
    const summed = s.lines.reduce((acc, l) => acc + l.totalMinor, 0n);
    expect(s.totalMinor).toBe(summed);
  });

  it('rejects negative completions', () => {
    expect(() =>
      computePayout({
        creatorId: 'c',
        periodStart: new Date(),
        periodEnd: new Date(),
        explanations: [stats({ completions: -5 })],
      }),
    ).toThrow(RangeError);
  });
});

describe('distributePool', () => {
  const stmt = (id: string, total: bigint) => ({
    creatorId: id,
    periodStart: new Date('2026-07-01'),
    periodEnd: new Date('2026-07-31'),
    lines: [],
    baseMinor: total,
    valueAddedBonusMinor: 0n,
    tipsMinor: 0n,
    totalMinor: total,
    currency: 'PEN',
  });

  it('pays everyone in full when the pool covers the total', () => {
    const out = distributePool([stmt('a', 100n), stmt('b', 200n)], 1000n);
    expect(out.get('a')).toBe(100n);
    expect(out.get('b')).toBe(200n);
  });

  it('scales proportionally when the pool is short, preserving relative signal', () => {
    const out = distributePool([stmt('a', 100n), stmt('b', 300n)], 200n);
    // b earned 3x a, so b receives 3x a.
    expect(out.get('b')! > out.get('a')! * 2n).toBe(true);
  });

  it('distributes the pool exactly, to the last minor unit', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 1, max: 100000 }), { minLength: 1, maxLength: 20 }),
        fc.integer({ min: 1, max: 1000000 }),
        (earned, pool) => {
          const statements = earned.map((e, i) => stmt(`c${i}`, BigInt(e)));
          const totalEarned = earned.reduce((a, b) => a + b, 0);
          const out = distributePool(statements, BigInt(pool));
          let distributed = 0n;
          for (const v of out.values()) distributed += v;

          const expected = pool >= totalEarned ? BigInt(totalEarned) : BigInt(pool);
          expect(distributed).toBe(expected);
        },
      ),
    );
  });

  it('returns nothing when no one earned anything', () => {
    expect(distributePool([stmt('a', 0n)], 1000n).size).toBe(0);
  });
});

describe('assignExplanation', () => {
  const cand = (id: string, over: Partial<ExplanationCandidate> = {}): ExplanationCandidate => ({
    id,
    creatorId: `creator-${id}`,
    styleTags: [],
    valueAdded: null,
    valueAddedSe: null,
    vaSampleSize: 0,
    ...over,
  });

  it('returns null when no candidates exist', () => {
    expect(
      assignExplanation({
        userId: 'u',
        conceptId: 'c',
        mastery: 0.5,
        candidates: [],
        epoch: '2026-W30',
      }),
    ).toBeNull();
  });

  it('does not randomise when only one explanation exists', () => {
    const r = assignExplanation({
      userId: 'u',
      conceptId: 'c',
      mastery: 0.5,
      candidates: [cand('a')],
      epoch: '2026-W30',
    });
    expect(r?.arm).toBe('none');
  });

  it('is reproducible for the same identifiers — the audit guarantee', () => {
    const args = {
      userId: 'user-42',
      conceptId: 'concept-7',
      mastery: 0.5,
      candidates: [cand('a'), cand('b'), cand('c')],
      epoch: '2026-W30',
    };
    const first = assignExplanation(args);
    for (let i = 0; i < 50; i++) {
      expect(assignExplanation(args)).toEqual(first);
    }
  });

  it('randomises roughly a quarter of traffic across many learners', () => {
    let randomArm = 0;
    const n = 4000;
    for (let i = 0; i < n; i++) {
      const r = assignExplanation({
        userId: `user-${i}`,
        conceptId: 'concept-1',
        mastery: 0.5,
        candidates: [cand('a'), cand('b')],
        epoch: '2026-W30',
      });
      if (r?.arm === 'random') randomArm++;
    }
    expect(randomArm / n).toBeGreaterThan(0.2);
    expect(randomArm / n).toBeLessThan(0.3);
  });

  it('stratifies by prior mastery', () => {
    expect(masteryStratum(0.1)).toBe('low');
    expect(masteryStratum(0.5)).toBe('mid');
    expect(masteryStratum(0.9)).toBe('high');
  });
});

describe('rankByEstimatedEffect', () => {
  const cand = (
    id: string,
    valueAdded: number | null,
    valueAddedSe: number | null,
    n: number,
  ): ExplanationCandidate => ({
    id,
    creatorId: 'x',
    styleTags: [],
    valueAdded,
    valueAddedSe,
    vaSampleSize: n,
  });

  it('ranks by the lower confidence bound, not the point estimate', () => {
    const noisy = cand('noisy', 0.4, 0.35, 500);
    const solid = cand('solid', 0.2, 0.02, 500);
    expect(rankByEstimatedEffect([noisy, solid])[0]!.id).toBe('solid');
  });

  it('gives unmeasured content enough standing to become measurable', () => {
    const unmeasured = cand('new', null, null, 0);
    const provenIneffective = cand('bad', 0.0, 0.01, 900);
    expect(rankByEstimatedEffect([provenIneffective, unmeasured])[0]!.id).toBe('new');
  });
});

describe('estimateValueAdded', () => {
  const outcomes = (n: number, delta: number, stratum: 'low' | 'mid' | 'high') =>
    Array.from({ length: n }, (): AssignmentOutcome => ({ stratum, masteryDelta: delta }));

  it('refuses to estimate below the sample threshold', () => {
    const r = estimateValueAdded(outcomes(50, 0.2, 'mid'), new Map([['mid', 0.1]]));
    expect(r.valueAdded).toBeNull();
    expect(r.reason).toContain('insufficient sample');
  });

  it('estimates a positive effect against a lower baseline', () => {
    const r = estimateValueAdded(outcomes(200, 0.25, 'mid'), new Map([['mid', 0.1]]));
    expect(r.valueAdded).toBeCloseTo(0.15, 6);
  });

  it('returns null when no stratum has a valid baseline', () => {
    const r = estimateValueAdded(outcomes(200, 0.25, 'mid'), new Map());
    expect(r.valueAdded).toBeNull();
  });

  it('ignores strata below the minimum sample', () => {
    const mixed = [...outcomes(200, 0.3, 'mid'), ...outcomes(5, 5.0, 'high')];
    const r = estimateValueAdded(
      mixed,
      new Map([
        ['mid', 0.1],
        ['high', 0.1],
      ]),
    );
    // The tiny high-stratum group with an absurd effect must not contribute.
    expect(r.valueAdded).toBeCloseTo(0.2, 6);
    expect(r.perStratum).toHaveLength(1);
  });

  it('pools across strata weighted by sample size', () => {
    const mixed = [...outcomes(150, 0.3, 'low'), ...outcomes(50, 0.1, 'high')];
    const r = estimateValueAdded(
      mixed,
      new Map([
        ['low', 0.1],
        ['high', 0.1],
      ]),
    );
    // Weighted toward the larger low stratum: (150*0.2 + 50*0.0)/200 = 0.15
    expect(r.valueAdded).toBeCloseTo(0.15, 6);
    expect(r.standardError).not.toBeNull();
  });
});
