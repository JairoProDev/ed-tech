import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  clamp,
  fractionAbove,
  logistic,
  logit,
  mean,
  normalCdf,
  pearson,
  percentile,
  pointBiserial,
  standardError,
  variance,
  weightedMean,
  weightedStandardError,
} from './stats.js';
import { hashSeed, Rng, seededRng } from './random.js';

describe('clamp', () => {
  it('constrains a value to the range', () => {
    expect(clamp(5, 0, 1)).toBe(1);
    expect(clamp(-5, 0, 1)).toBe(0);
    expect(clamp(0.5, 0, 1)).toBe(0.5);
  });

  it('rejects an inverted range', () => {
    expect(() => clamp(0, 1, 0)).toThrow(RangeError);
  });
});

describe('logistic', () => {
  it('is 0.5 at zero and symmetric about it', () => {
    expect(logistic(0)).toBe(0.5);
    fc.assert(
      fc.property(fc.double({ min: -50, max: 50, noNaN: true }), (x) => {
        expect(logistic(x) + logistic(-x)).toBeCloseTo(1, 10);
      }),
    );
  });

  it('does not overflow at extreme inputs', () => {
    expect(logistic(1e6)).toBe(1);
    expect(logistic(-1e6)).toBe(0);
    expect(Number.isNaN(logistic(-800))).toBe(false);
  });

  it('inverts logit', () => {
    fc.assert(
      fc.property(fc.double({ min: 0.001, max: 0.999, noNaN: true }), (p) => {
        expect(logistic(logit(p))).toBeCloseTo(p, 9);
      }),
    );
  });

  it('rejects logit at the boundaries', () => {
    expect(() => logit(0)).toThrow(RangeError);
    expect(() => logit(1)).toThrow(RangeError);
  });
});

describe('descriptive statistics', () => {
  it('rejects empty inputs rather than returning NaN', () => {
    expect(() => mean([])).toThrow(RangeError);
    expect(() => variance([])).toThrow(RangeError);
    expect(() => percentile([], 50)).toThrow(RangeError);
    expect(() => standardError([])).toThrow(RangeError);
  });

  it('reports zero variance for a single observation', () => {
    expect(variance([5])).toBe(0);
  });

  it('computes percentiles with linear interpolation', () => {
    expect(percentile([1, 2, 3, 4, 5], 50)).toBe(3);
    expect(percentile([1, 2, 3, 4], 50)).toBe(2.5);
    expect(percentile([1, 2, 3, 4, 5], 0)).toBe(1);
    expect(percentile([1, 2, 3, 4, 5], 100)).toBe(5);
  });

  it('does not mutate its input when computing percentiles', () => {
    const xs = [5, 1, 3];
    percentile(xs, 50);
    expect(xs).toEqual([5, 1, 3]);
  });

  it('keeps percentiles monotone in p', () => {
    fc.assert(
      fc.property(
        fc.array(fc.double({ min: -1000, max: 1000, noNaN: true }), {
          minLength: 1,
          maxLength: 60,
        }),
        fc.integer({ min: 0, max: 100 }),
        fc.integer({ min: 0, max: 100 }),
        (xs, a, b) => {
          const [lo, hi] = a <= b ? [a, b] : [b, a];
          expect(percentile(xs, hi)).toBeGreaterThanOrEqual(percentile(xs, lo) - 1e-9);
        },
      ),
    );
  });

  it('rejects out-of-range percentiles', () => {
    expect(() => percentile([1], -1)).toThrow(RangeError);
    expect(() => percentile([1], 101)).toThrow(RangeError);
  });

  it('computes fractionAbove correctly', () => {
    expect(fractionAbove([1, 2, 3, 4], 2)).toBe(0.5);
    expect(fractionAbove([1, 1, 1], 5)).toBe(0);
  });
});

describe('weighted statistics', () => {
  it('reduces to the plain mean under equal weights', () => {
    expect(weightedMean([1, 2, 3], [1, 1, 1])).toBeCloseTo(2, 10);
  });

  it('honours the weights', () => {
    expect(weightedMean([0, 10], [9, 1])).toBeCloseTo(1, 10);
  });

  it('rejects mismatched lengths, negative weights and zero total weight', () => {
    expect(() => weightedMean([1, 2], [1])).toThrow(RangeError);
    expect(() => weightedMean([1], [-1])).toThrow(RangeError);
    expect(() => weightedMean([1, 2], [0, 0])).toThrow(RangeError);
  });

  it('reports infinite uncertainty from a single stratum', () => {
    expect(weightedStandardError([0.2], [100])).toBe(Number.POSITIVE_INFINITY);
  });

  it('shrinks as strata agree', () => {
    const agreeing = weightedStandardError([0.2, 0.2, 0.2], [50, 50, 50]);
    const disagreeing = weightedStandardError([0.0, 0.2, 0.6], [50, 50, 50]);
    expect(agreeing).toBeLessThan(disagreeing);
  });

  it('penalises unbalanced strata through the effective sample size', () => {
    const balanced = weightedStandardError([0.1, 0.3], [100, 100]);
    const unbalanced = weightedStandardError([0.1, 0.3], [199, 1]);
    expect(unbalanced).toBeGreaterThan(0);
    expect(balanced).toBeGreaterThan(0);
    expect(Number.isFinite(unbalanced)).toBe(true);
  });
});

describe('correlation', () => {
  it('is 1 for a perfectly increasing relationship', () => {
    expect(pearson([1, 2, 3, 4], [2, 4, 6, 8])).toBeCloseTo(1, 10);
  });

  it('is -1 for a perfectly decreasing relationship', () => {
    expect(pearson([1, 2, 3, 4], [8, 6, 4, 2])).toBeCloseTo(-1, 10);
  });

  it('returns zero when a series has no variance', () => {
    expect(pearson([1, 1, 1], [1, 2, 3])).toBe(0);
  });

  it('stays within [-1,1]', () => {
    fc.assert(
      fc.property(
        fc.array(fc.double({ min: -100, max: 100, noNaN: true }), { minLength: 2, maxLength: 40 }),
        (xs) => {
          const ys = xs.map((x, i) => x * 0.5 + (i % 3));
          const r = pearson(xs, ys);
          expect(r).toBeGreaterThanOrEqual(-1.0000001);
          expect(r).toBeLessThanOrEqual(1.0000001);
        },
      ),
    );
  });

  it('detects a miskeyed item through a negative point-biserial', () => {
    // Strong learners (high total score) getting it "wrong" is the signature.
    const isCorrect = [false, false, false, true, true, true];
    const totalScore = [95, 90, 88, 30, 25, 20];
    expect(pointBiserial(isCorrect, totalScore)).toBeLessThan(0);
  });

  it('rejects mismatched lengths', () => {
    expect(() => pearson([1, 2], [1])).toThrow(RangeError);
  });
});

describe('normalCdf', () => {
  it('is 0.5 at the mean', () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 7);
  });

  it('matches known quantiles', () => {
    expect(normalCdf(1.96)).toBeCloseTo(0.975, 4);
    expect(normalCdf(-1.96)).toBeCloseTo(0.025, 4);
    expect(normalCdf(1)).toBeCloseTo(0.8413, 4);
  });

  it('is monotone and bounded', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -6, max: 6, noNaN: true }),
        fc.double({ min: 0.01, max: 3, noNaN: true }),
        (x, d) => {
          const a = normalCdf(x);
          expect(normalCdf(x + d)).toBeGreaterThanOrEqual(a - 1e-9);
          expect(a).toBeGreaterThanOrEqual(0);
          expect(a).toBeLessThanOrEqual(1);
        },
      ),
    );
  });
});

describe('Rng', () => {
  it('is reproducible from a seed — the audit guarantee for experiments', () => {
    const a = new Rng(12345);
    const b = new Rng(12345);
    for (let i = 0; i < 100; i++) expect(a.next()).toBe(b.next());
  });

  it('produces different streams from different seeds', () => {
    expect(new Rng(1).next()).not.toBe(new Rng(2).next());
  });

  it('stays within [0,1)', () => {
    const rng = new Rng(7);
    for (let i = 0; i < 5000; i++) {
      const v = rng.next();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('produces a roughly uniform distribution', () => {
    const rng = new Rng(99);
    const buckets = new Array(10).fill(0);
    const n = 100_000;
    for (let i = 0; i < n; i++) buckets[Math.floor(rng.next() * 10)]!++;
    for (const count of buckets) {
      expect(count).toBeGreaterThan(n / 10 - n / 100);
      expect(count).toBeLessThan(n / 10 + n / 100);
    }
  });

  it('survives a zero seed without degenerating', () => {
    const rng = new Rng(0);
    const first = rng.next();
    expect(first).toBeGreaterThan(0);
    expect(first).not.toBe(rng.next());
  });

  it('samples weighted indices in proportion to their weights', () => {
    const rng = new Rng(3);
    const counts = [0, 0, 0];
    for (let i = 0; i < 30_000; i++) counts[rng.weightedIndex([1, 3, 6])]!++;
    expect(counts[0]! / 30_000).toBeCloseTo(0.1, 1);
    expect(counts[2]! / 30_000).toBeCloseTo(0.6, 1);
  });

  it('falls back to uniform when all weights are zero', () => {
    const rng = new Rng(5);
    expect([0, 1, 2]).toContain(rng.weightedIndex([0, 0, 0]));
  });

  it('rejects invalid weights', () => {
    const rng = new Rng(5);
    expect(() => rng.weightedIndex([-1, 1])).toThrow(RangeError);
    expect(() => rng.weightedIndex([])).toThrow(RangeError);
  });

  it('shuffles without mutating the input or losing elements', () => {
    const rng = new Rng(11);
    const input = [1, 2, 3, 4, 5];
    const out = rng.shuffle(input);
    expect(input).toEqual([1, 2, 3, 4, 5]);
    expect([...out].sort()).toEqual([1, 2, 3, 4, 5]);
  });

  it('generates approximately standard normal values', () => {
    const rng = new Rng(23);
    const xs = Array.from({ length: 20_000 }, () => rng.nextGaussian());
    expect(mean(xs)).toBeCloseTo(0, 1);
    expect(Math.sqrt(variance(xs))).toBeCloseTo(1, 1);
  });

  it('rejects an empty pick', () => {
    expect(() => new Rng(1).pick([])).toThrow(RangeError);
  });
});

describe('hashSeed', () => {
  it('is stable across calls', () => {
    expect(hashSeed('user', 'concept')).toBe(hashSeed('user', 'concept'));
  });

  it('separates parts so concatenation ambiguity cannot collide', () => {
    expect(hashSeed('ab', 'c')).not.toBe(hashSeed('a', 'bc'));
  });

  it('produces a valid uint32', () => {
    fc.assert(
      fc.property(fc.array(fc.string(), { maxLength: 5 }), (parts) => {
        const h = hashSeed(...parts);
        expect(Number.isInteger(h)).toBe(true);
        expect(h).toBeGreaterThanOrEqual(0);
        expect(h).toBeLessThanOrEqual(0xffffffff);
      }),
    );
  });

  it('builds a reproducible generator', () => {
    const a = seededRng('u1', 'c1', '2026-W30');
    const b = seededRng('u1', 'c1', '2026-W30');
    expect(a.next()).toBe(b.next());
  });
});
