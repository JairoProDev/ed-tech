import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  estimateTheta,
  fisherInformation,
  irtProbability,
  marginalReliability,
  standardErrorOfMeasurement,
  testInformation,
} from './irt.js';
import { DEFAULT_IRT_PRIOR, type IrtParameters } from '../types.js';

const calibrated = (a: number, b: number, c: number): IrtParameters => ({
  a,
  b,
  c,
  calibratedN: 500,
});

/** Generator for plausible, identifiable item parameters. */
const arbParams = fc
  .record({
    a: fc.double({ min: 0.3, max: 2.5, noNaN: true }),
    b: fc.double({ min: -3, max: 3, noNaN: true }),
    c: fc.double({ min: 0, max: 0.35, noNaN: true }),
  })
  .map(({ a, b, c }) => calibrated(a, b, c));

const arbTheta = fc.double({ min: -4, max: 4, noNaN: true });

describe('irtProbability', () => {
  it('returns exactly the halfway point between c and 1 at theta = b', () => {
    const p = calibrated(1.4, 0.7, 0.2);
    expect(irtProbability(0.7, p)).toBeCloseTo(0.2 + (1 - 0.2) / 2, 10);
  });

  it('is bounded below by the guessing parameter and above by 1', () => {
    fc.assert(
      fc.property(arbTheta, arbParams, (t, p) => {
        const prob = irtProbability(t, p);
        expect(prob).toBeGreaterThanOrEqual(p.c - 1e-9);
        expect(prob).toBeLessThanOrEqual(1);
      }),
    );
  });

  it('is monotonically increasing in ability', () => {
    fc.assert(
      fc.property(arbTheta, fc.double({ min: 0.01, max: 3, noNaN: true }), arbParams, (t, d, p) => {
        expect(irtProbability(t + d, p)).toBeGreaterThanOrEqual(irtProbability(t, p) - 1e-12);
      }),
    );
  });

  it('is monotonically decreasing in item difficulty', () => {
    fc.assert(
      fc.property(arbTheta, arbParams, fc.double({ min: 0.01, max: 2, noNaN: true }), (t, p, d) => {
        const harder = { ...p, b: p.b + d };
        expect(irtProbability(t, harder)).toBeLessThanOrEqual(irtProbability(t, p) + 1e-12);
      }),
    );
  });

  it('does not overflow at extreme abilities', () => {
    const p = calibrated(2.5, 0, 0.2);
    expect(irtProbability(1e6, p)).toBeCloseTo(1, 6);
    expect(irtProbability(-1e6, p)).toBeCloseTo(0.2, 6);
  });
});

describe('fisherInformation', () => {
  it('is never negative', () => {
    fc.assert(
      fc.property(arbTheta, arbParams, (t, p) => {
        expect(fisherInformation(t, p)).toBeGreaterThanOrEqual(0);
      }),
    );
  });

  it('peaks near the item difficulty', () => {
    const p = calibrated(1.5, 0.5, 0.2);
    const atB = fisherInformation(0.5, p);
    expect(atB).toBeGreaterThan(fisherInformation(-2.5, p));
    expect(atB).toBeGreaterThan(fisherInformation(3.5, p));
  });

  it('rises with discrimination', () => {
    const low = calibrated(0.5, 0, 0.2);
    const high = calibrated(2.0, 0, 0.2);
    expect(fisherInformation(0, high)).toBeGreaterThan(fisherInformation(0, low));
  });

  it('falls as guessing rises, because guesses carry no information', () => {
    const clean = calibrated(1.2, 0, 0.0);
    const guessy = calibrated(1.2, 0, 0.35);
    expect(fisherInformation(0, guessy)).toBeLessThan(fisherInformation(0, clean));
  });
});

describe('estimateTheta', () => {
  it('returns the prior when there is no evidence', () => {
    const { theta, se } = estimateTheta([]);
    expect(theta).toBe(0);
    expect(se).toBe(1);
  });

  it('handles an all-correct vector, where maximum likelihood is undefined', () => {
    const responses = Array.from({ length: 12 }, () => ({
      params: calibrated(1.2, 0, 0.2),
      isCorrect: true,
    }));
    const { theta, se } = estimateTheta(responses);
    expect(Number.isFinite(theta)).toBe(true);
    expect(theta).toBeGreaterThan(1);
    expect(se).toBeGreaterThan(0);
    expect(se).toBeLessThan(1);
  });

  it('handles an all-incorrect vector', () => {
    const responses = Array.from({ length: 12 }, () => ({
      params: calibrated(1.2, 0, 0.2),
      isCorrect: false,
    }));
    const { theta } = estimateTheta(responses);
    expect(Number.isFinite(theta)).toBe(true);
    expect(theta).toBeLessThan(-0.5);
  });

  it('recovers a known ability from simulated responses', () => {
    // Simulate a learner at theta = 1.0 against a 60-item bank spanning difficulty.
    const trueTheta = 1.0;
    const responses = Array.from({ length: 60 }, (_, i) => {
      const b = -2.5 + (5 * i) / 59;
      const params = calibrated(1.4, b, 0.2);
      // Deterministic: correct exactly when probability exceeds the median.
      const p = irtProbability(trueTheta, params);
      return { params, isCorrect: p > 0.5 };
    });

    const { theta } = estimateTheta(responses);
    expect(theta).toBeGreaterThan(0.4);
    expect(theta).toBeLessThan(1.8);
  });

  it('shrinks the standard error as evidence accumulates', () => {
    const build = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        params: calibrated(1.3, (i % 5) - 2, 0.2),
        isCorrect: i % 3 !== 0,
      }));

    const few = estimateTheta(build(5));
    const many = estimateTheta(build(120));
    expect(many.se).toBeLessThan(few.se);
  });

  it('always returns a finite estimate for any response vector', () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ params: arbParams, isCorrect: fc.boolean() }), {
          minLength: 1,
          maxLength: 80,
        }),
        (responses) => {
          const { theta, se } = estimateTheta(responses);
          expect(Number.isFinite(theta)).toBe(true);
          expect(Number.isFinite(se)).toBe(true);
          expect(se).toBeGreaterThan(0);
        },
      ),
    );
  });

  it('holds a and c at the prior for under-calibrated items', () => {
    // An item with a smuggled-in high discrimination but no calibration data
    // must behave exactly like the prior.
    const uncalibrated: IrtParameters = { a: 3.0, b: 0.5, c: 0.01, calibratedN: 10 };
    const asPrior: IrtParameters = {
      a: DEFAULT_IRT_PRIOR.a,
      b: 0.5,
      c: DEFAULT_IRT_PRIOR.c,
      calibratedN: 10,
    };
    expect(estimateTheta([{ params: uncalibrated, isCorrect: true }]).theta).toBeCloseTo(
      estimateTheta([{ params: asPrior, isCorrect: true }]).theta,
      12,
    );
  });
});

describe('test information and reliability', () => {
  it('reports infinite measurement error for an empty form', () => {
    expect(standardErrorOfMeasurement(0, [])).toBe(Number.POSITIVE_INFINITY);
    expect(marginalReliability(0, [])).toBe(0);
  });

  it('increases reliability as the form lengthens', () => {
    const item = calibrated(1.5, 0, 0.2);
    const short = Array.from({ length: 5 }, () => item);
    const long = Array.from({ length: 60 }, () => item);
    expect(marginalReliability(0, long)).toBeGreaterThan(marginalReliability(0, short));
    expect(standardErrorOfMeasurement(0, long)).toBeLessThan(
      standardErrorOfMeasurement(0, short),
    );
  });

  it('keeps reliability within [0,1]', () => {
    fc.assert(
      fc.property(arbTheta, fc.array(arbParams, { minLength: 1, maxLength: 50 }), (t, items) => {
        const r = marginalReliability(t, items);
        expect(r).toBeGreaterThanOrEqual(0);
        expect(r).toBeLessThanOrEqual(1);
      }),
    );
  });

  it('sums item information additively', () => {
    const a = calibrated(1.2, -0.5, 0.2);
    const b = calibrated(0.9, 1.1, 0.25);
    expect(testInformation(0.3, [a, b])).toBeCloseTo(
      fisherInformation(0.3, a) + fisherInformation(0.3, b),
      10,
    );
  });
});
