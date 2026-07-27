import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { bktUpdate, deriveGrade, masteryStandardError, type BktObservation } from './bkt.js';
import { Grade, type IntegrityTier, type IrtParameters } from '../types.js';

const params = (a = 1.2, b = 0, c = 0.2): IrtParameters => ({ a, b, c, calibratedN: 500 });

const obs = (over: Partial<BktObservation> = {}): BktObservation => ({
  isCorrect: true,
  itemParams: params(),
  hintsUsed: 0,
  timeRatio: 1,
  tier: 'proctored',
  ...over,
});

describe('bktUpdate', () => {
  it('raises mastery on a correct answer and lowers the posterior on a wrong one', () => {
    const correct = bktUpdate(0.5, obs({ isCorrect: true }));
    const wrong = bktUpdate(0.5, obs({ isCorrect: false }));
    expect(correct.mastery).toBeGreaterThan(0.5);
    expect(wrong.posteriorBeforeLearning).toBeLessThan(0.5);
  });

  it('keeps mastery within [0,1] for any input', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.boolean(),
        fc.integer({ min: 0, max: 5 }),
        fc.double({ min: 0, max: 5, noNaN: true }),
        fc.constantFrom<IntegrityTier>('practice', 'verified', 'proctored', 'in_person'),
        (prior, isCorrect, hints, timeRatio, tier) => {
          const r = bktUpdate(prior, obs({ isCorrect, hintsUsed: hints, timeRatio, tier }));
          expect(r.mastery).toBeGreaterThanOrEqual(0);
          expect(r.mastery).toBeLessThanOrEqual(1);
        },
      ),
    );
  });

  it('rejects an out-of-range prior', () => {
    expect(() => bktUpdate(-0.1, obs())).toThrow(RangeError);
    expect(() => bktUpdate(1.5, obs())).toThrow(RangeError);
    expect(() => bktUpdate(Number.NaN, obs())).toThrow(RangeError);
  });

  it('discounts a correct answer that required hints', () => {
    const unaided = bktUpdate(0.4, obs({ hintsUsed: 0 }));
    const oneHint = bktUpdate(0.4, obs({ hintsUsed: 1 }));
    const threeHints = bktUpdate(0.4, obs({ hintsUsed: 3 }));

    expect(oneHint.mastery).toBeLessThan(unaided.mastery);
    expect(threeHints.mastery).toBeLessThan(oneHint.mastery);
    expect(threeHints.effectiveGuess).toBeGreaterThan(unaided.effectiveGuess);
  });

  it('discounts a correct answer produced implausibly fast', () => {
    const normal = bktUpdate(0.4, obs({ timeRatio: 1.0 }));
    const instant = bktUpdate(0.4, obs({ timeRatio: 0.05 }));
    expect(instant.mastery).toBeLessThan(normal.mastery);
  });

  it('derives less slip from more discriminating items', () => {
    const sharp = bktUpdate(0.5, obs({ itemParams: params(2.2) }));
    const blunt = bktUpdate(0.5, obs({ itemParams: params(0.5) }));
    expect(sharp.effectiveSlip).toBeLessThan(blunt.effectiveSlip);
  });

  it('weights practice evidence below proctored evidence', () => {
    const practice = bktUpdate(0.4, obs({ tier: 'practice' }));
    const proctored = bktUpdate(0.4, obs({ tier: 'proctored' }));
    expect(practice.evidenceWeight).toBeLessThan(proctored.evidenceWeight);
    expect(practice.mastery).toBeLessThan(proctored.mastery);
  });

  it('barely moves the estimate when session integrity is zero', () => {
    const r = bktUpdate(0.5, obs({ integrityWeight: 0 }));
    expect(r.mastery).toBeCloseTo(0.5, 6);
  });

  it('converges toward high mastery under sustained correct answers', () => {
    let mastery = 0.1;
    for (let i = 0; i < 25; i++) {
      mastery = bktUpdate(mastery, obs({ isCorrect: true })).mastery;
    }
    expect(mastery).toBeGreaterThan(0.9);
  });

  it('does not let a guessy item alone establish mastery', () => {
    // A very high-guessing item carries little information; one correct answer
    // should not move an uninformed prior very far.
    const r = bktUpdate(0.2, obs({ itemParams: params(0.5, 0, 0.5) }));
    expect(r.mastery).toBeLessThan(0.6);
  });
});

describe('masteryStandardError', () => {
  it('returns maximum uncertainty with no evidence', () => {
    expect(masteryStandardError(0.5, 0, 0)).toBe(0.5);
  });

  it('shrinks as evidence accumulates', () => {
    const few = masteryStandardError(0.7, 5, 0);
    const many = masteryStandardError(0.7, 200, 0);
    expect(many).toBeLessThan(few);
  });

  it('counts verified evidence as worth more', () => {
    const unverified = masteryStandardError(0.7, 50, 0);
    const verified = masteryStandardError(0.7, 50, 50);
    expect(verified).toBeLessThan(unverified);
  });

  it('stays within sane bounds', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.integer({ min: 0, max: 10000 }),
        fc.integer({ min: 0, max: 10000 }),
        (m, n, v) => {
          const se = masteryStandardError(m, n, v);
          expect(se).toBeGreaterThanOrEqual(0.01);
          expect(se).toBeLessThanOrEqual(0.5);
        },
      ),
    );
  });
});

describe('deriveGrade', () => {
  it('grades any incorrect answer as Again', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 5 }),
        fc.double({ min: 0, max: 5, noNaN: true }),
        (hints, timeRatio) => {
          expect(deriveGrade({ isCorrect: false, hintsUsed: hints, timeRatio, confidence: 5 })).toBe(
            Grade.Again,
          );
        },
      ),
    );
  });

  it('grades a heavily hinted correct answer as Hard', () => {
    expect(deriveGrade({ isCorrect: true, hintsUsed: 3, timeRatio: 1, confidence: 5 })).toBe(
      Grade.Hard,
    );
  });

  it('grades a fast, confident, unaided answer as Easy', () => {
    expect(deriveGrade({ isCorrect: true, hintsUsed: 0, timeRatio: 0.5, confidence: 5 })).toBe(
      Grade.Easy,
    );
  });

  it('refuses to grade an implausibly fast answer as Easy', () => {
    // Otherwise a copied answer would earn the longest possible interval.
    expect(deriveGrade({ isCorrect: true, hintsUsed: 0, timeRatio: 0.02, confidence: 5 })).toBe(
      Grade.Good,
    );
  });

  it('grades a laboured but correct answer as Hard', () => {
    expect(deriveGrade({ isCorrect: true, hintsUsed: 0, timeRatio: 2.5, confidence: 2 })).toBe(
      Grade.Hard,
    );
  });

  it('always returns a valid grade', () => {
    fc.assert(
      fc.property(
        fc.boolean(),
        fc.integer({ min: 0, max: 6 }),
        fc.double({ min: 0, max: 10, noNaN: true }),
        fc.option(fc.integer({ min: 1, max: 5 }), { nil: null }),
        (isCorrect, hintsUsed, timeRatio, confidence) => {
          const g = deriveGrade({ isCorrect, hintsUsed, timeRatio, confidence });
          expect([Grade.Again, Grade.Hard, Grade.Good, Grade.Easy]).toContain(g);
        },
      ),
    );
  });
});
