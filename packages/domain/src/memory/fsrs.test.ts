import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  FACTOR,
  initialDifficulty,
  initialStability,
  nextInterval,
  retrievability,
  reviewMemory,
  stabilityAfterLapse,
  stabilityAfterRecall,
  type MemoryState,
} from './fsrs.js';
import { Grade } from '../types.js';

describe('retrievability', () => {
  it('is exactly 0.9 when elapsed time equals stability — the definition of S', () => {
    // FACTOR is chosen precisely so this identity holds.
    expect(retrievability(10, 10)).toBeCloseTo(0.9, 10);
    expect(retrievability(1, 1)).toBeCloseTo(0.9, 10);
    expect(retrievability(365, 365)).toBeCloseTo(0.9, 10);
    expect(FACTOR).toBeCloseTo(19 / 81, 12);
  });

  it('is 1 at zero elapsed time and 0 with no stability', () => {
    expect(retrievability(0, 10)).toBe(1);
    expect(retrievability(5, 0)).toBe(0);
  });

  it('decreases monotonically with elapsed time', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.1, max: 1000, noNaN: true }),
        fc.double({ min: 0, max: 500, noNaN: true }),
        fc.double({ min: 0.01, max: 500, noNaN: true }),
        (stability, t, dt) => {
          expect(retrievability(t + dt, stability)).toBeLessThanOrEqual(
            retrievability(t, stability) + 1e-12,
          );
        },
      ),
    );
  });

  it('increases monotonically with stability', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 1, max: 200, noNaN: true }),
        fc.double({ min: 0.1, max: 100, noNaN: true }),
        fc.double({ min: 0.1, max: 100, noNaN: true }),
        (t, s, ds) => {
          expect(retrievability(t, s + ds)).toBeGreaterThanOrEqual(retrievability(t, s) - 1e-12);
        },
      ),
    );
  });

  it('stays within [0,1] for any input', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 1e6, noNaN: true }),
        fc.double({ min: 0, max: 1e5, noNaN: true }),
        (t, s) => {
          const r = retrievability(t, s);
          expect(r).toBeGreaterThanOrEqual(0);
          expect(r).toBeLessThanOrEqual(1);
        },
      ),
    );
  });

  it('has a fatter tail than exponential decay — the core empirical correction', () => {
    // At 4x stability, exponential decay would leave e^(-4*ln(1/0.9)) ~ 0.656.
    // The power law leaves substantially more, which is why exponential
    // schedulers over-review old material.
    const powerLaw = retrievability(40, 10);
    const exponential = Math.pow(0.9, 4);
    expect(powerLaw).toBeGreaterThan(exponential);
  });
});

describe('nextInterval', () => {
  it('inverts retrievability exactly', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 1, max: 500, noNaN: true }),
        fc.double({ min: 0.7, max: 0.98, noNaN: true }),
        (stability, target) => {
          const interval = nextInterval(stability, target);
          expect(retrievability(interval, stability)).toBeCloseTo(target, 8);
        },
      ),
    );
  });

  it('returns the stability itself when targeting 90% retention', () => {
    expect(nextInterval(30, 0.9)).toBeCloseTo(30, 8);
  });

  it('demands shorter intervals for higher retention targets', () => {
    expect(nextInterval(50, 0.97)).toBeLessThan(nextInterval(50, 0.85));
  });

  it('rejects impossible retention targets', () => {
    expect(() => nextInterval(10, 0)).toThrow(RangeError);
    expect(() => nextInterval(10, 1)).toThrow(RangeError);
  });
});

describe('difficulty and stability updates', () => {
  it('assigns lower initial difficulty to easier-graded first reviews', () => {
    expect(initialDifficulty(Grade.Easy)).toBeLessThan(initialDifficulty(Grade.Again));
  });

  it('assigns longer initial stability to better first grades', () => {
    expect(initialStability(Grade.Easy)).toBeGreaterThan(initialStability(Grade.Again));
    expect(initialStability(Grade.Good)).toBeGreaterThan(initialStability(Grade.Hard));
  });

  it('keeps difficulty within [1,10] across arbitrary review chains', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(Grade.Again, Grade.Hard, Grade.Good, Grade.Easy), {
          minLength: 1,
          maxLength: 60,
        }),
        (grades) => {
          let state: MemoryState | null = null;
          for (const g of grades) {
            const next = reviewMemory(state, g, 3);
            expect(next.difficulty).toBeGreaterThanOrEqual(1);
            expect(next.difficulty).toBeLessThanOrEqual(10);
            state = next;
          }
        },
      ),
    );
  });

  it('never lets a lapse increase stability', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 1, max: 300, noNaN: true }),
        fc.double({ min: 1, max: 10, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (s, d, r) => {
          expect(stabilityAfterLapse(s, d, r)).toBeLessThanOrEqual(s + 1e-9);
        },
      ),
    );
  });

  it('preserves savings on relapse rather than resetting to zero', () => {
    // Ebbinghaus savings: relearning is faster than first learning.
    const relearned = stabilityAfterLapse(100, 5, 0.3);
    expect(relearned).toBeGreaterThan(0);
    expect(relearned).toBeGreaterThan(initialStability(Grade.Again) * 0.5);
  });

  it('never lets a successful recall decrease stability', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 1, max: 300, noNaN: true }),
        fc.double({ min: 1, max: 10, noNaN: true }),
        fc.double({ min: 0.01, max: 0.99, noNaN: true }),
        fc.constantFrom(Grade.Hard, Grade.Good, Grade.Easy),
        (s, d, r, g) => {
          expect(stabilityAfterRecall(s, d, r, g)).toBeGreaterThanOrEqual(s - 1e-9);
        },
      ),
    );
  });

  it('grows stability more when recall succeeds at low retrievability', () => {
    // Retrieving something you had nearly forgotten is worth far more than
    // retrieving something fresh. This is the spacing effect itself.
    const hardWon = stabilityAfterRecall(50, 5, 0.6, Grade.Good);
    const easyWin = stabilityAfterRecall(50, 5, 0.99, Grade.Good);
    expect(hardWon).toBeGreaterThan(easyWin);
  });
});

describe('reviewMemory', () => {
  it('initialises on the first review', () => {
    const result = reviewMemory(null, Grade.Good, 0);
    expect(result.reps).toBe(1);
    expect(result.lapses).toBe(0);
    expect(result.stability).toBeGreaterThan(0);
  });

  it('records a lapse when the first review fails', () => {
    expect(reviewMemory(null, Grade.Again, 0).lapses).toBe(1);
  });

  it('does not count a same-day repeat as a lapse', () => {
    const first = reviewMemory(null, Grade.Good, 0);
    const sameDay = reviewMemory(first, Grade.Again, 0.2);
    expect(sameDay.lapses).toBe(first.lapses);
    expect(sameDay.reps).toBe(2);
  });

  it('accumulates lapses across separate days', () => {
    let state = reviewMemory(null, Grade.Good, 0);
    state = reviewMemory(state, Grade.Again, 5);
    state = reviewMemory(state, Grade.Again, 5);
    expect(state.lapses).toBe(2);
  });

  it('rejects negative elapsed time', () => {
    expect(() => reviewMemory(null, Grade.Good, -1)).toThrow(RangeError);
  });

  it('keeps stability finite and positive over long chains', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            grade: fc.constantFrom(Grade.Again, Grade.Hard, Grade.Good, Grade.Easy),
            days: fc.double({ min: 0, max: 400, noNaN: true }),
          }),
          { minLength: 1, maxLength: 80 },
        ),
        (reviews) => {
          let state: MemoryState | null = null;
          for (const r of reviews) {
            const next = reviewMemory(state, r.grade, r.days);
            expect(Number.isFinite(next.stability)).toBe(true);
            expect(next.stability).toBeGreaterThan(0);
            state = next;
          }
        },
      ),
    );
  });

  it('produces growing intervals for a consistently successful learner', () => {
    let state = reviewMemory(null, Grade.Good, 0);
    const intervals: number[] = [];
    for (let i = 0; i < 6; i++) {
      const interval = nextInterval(state.stability, 0.9);
      intervals.push(interval);
      state = reviewMemory(state, Grade.Good, interval);
    }
    for (let i = 1; i < intervals.length; i++) {
      expect(intervals[i]!).toBeGreaterThan(intervals[i - 1]!);
    }
  });
});
