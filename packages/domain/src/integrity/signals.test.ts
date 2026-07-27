import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  applyPolicy,
  assessIntegrity,
  countPatternInversions,
  responseVectorSimilarity,
  type SessionSignals,
} from './signals.js';

const clean = (over: Partial<SessionSignals> = {}): SessionSignals => ({
  itemCount: 40,
  implausiblyFastCount: 0,
  patternInversionCount: 0,
  focusLossEvents: 0,
  deviceChangedMidSession: false,
  peerSimilarity: 0,
  tierDivergence: null,
  ...over,
});

describe('assessIntegrity', () => {
  it('fully trusts a clean session', () => {
    const r = assessIntegrity(clean());
    expect(r.score).toBe(1);
    expect(r.band).toBe('trusted');
    expect(r.evidenceWeight).toBe(1);
    expect(r.requiresHumanReview).toBe(false);
  });

  it('keeps the score within [0,1] for any signal combination', () => {
    fc.assert(
      fc.property(
        fc.record({
          itemCount: fc.integer({ min: 1, max: 300 }),
          implausiblyFastCount: fc.integer({ min: 0, max: 300 }),
          patternInversionCount: fc.integer({ min: 0, max: 300 }),
          focusLossEvents: fc.integer({ min: 0, max: 500 }),
          deviceChangedMidSession: fc.boolean(),
          peerSimilarity: fc.double({ min: 0, max: 1, noNaN: true }),
          tierDivergence: fc.option(fc.double({ min: 0, max: 1, noNaN: true }), { nil: null }),
        }),
        (signals) => {
          const r = assessIntegrity(signals);
          expect(r.score).toBeGreaterThanOrEqual(0);
          expect(r.score).toBeLessThanOrEqual(1);
          expect(r.evidenceWeight).toBeGreaterThanOrEqual(0);
          expect(r.evidenceWeight).toBeLessThanOrEqual(1);
        },
      ),
    );
  });

  it('degrades monotonically as any single signal worsens', () => {
    const baseline = assessIntegrity(clean()).score;
    expect(assessIntegrity(clean({ implausiblyFastCount: 20 })).score).toBeLessThan(baseline);
    expect(assessIntegrity(clean({ peerSimilarity: 0.9 })).score).toBeLessThan(baseline);
    expect(assessIntegrity(clean({ focusLossEvents: 30 })).score).toBeLessThan(baseline);
    expect(assessIntegrity(clean({ deviceChangedMidSession: true })).score).toBeLessThan(baseline);
    expect(assessIntegrity(clean({ tierDivergence: 0.8 })).score).toBeLessThan(baseline);
  });

  it('treats short sessions leniently, because they cannot be diagnostic', () => {
    const short = assessIntegrity(clean({ itemCount: 3, implausiblyFastCount: 3 }));
    const long = assessIntegrity(clean({ itemCount: 60, implausiblyFastCount: 60 }));
    expect(short.score).toBeGreaterThan(long.score);
  });

  it('trusts an empty session rather than penalising it', () => {
    const r = assessIntegrity(clean({ itemCount: 0 }));
    expect(r.score).toBe(1);
    expect(r.band).toBe('trusted');
  });

  it('escalates an egregious session to human review', () => {
    const r = assessIntegrity(
      clean({
        itemCount: 50,
        implausiblyFastCount: 48,
        patternInversionCount: 40,
        peerSimilarity: 0.95,
        focusLossEvents: 60,
        deviceChangedMidSession: true,
        tierDivergence: 0.9,
      }),
    );
    expect(r.band).toBe('review');
    expect(r.requiresHumanReview).toBe(true);
    expect(r.evidenceWeight).toBe(0);
  });

  it('records a flag for every signal that fired', () => {
    const r = assessIntegrity(clean({ implausiblyFastCount: 5, deviceChangedMidSession: true }));
    expect(r.flags).toHaveProperty('speed_anomaly');
    expect(r.flags).toHaveProperty('device_switch');
    expect(r.flags).not.toHaveProperty('answer_collusion');
  });
});

describe('applyPolicy', () => {
  it('never accuses in the reduced band — the policy is silent there', () => {
    const p = applyPolicy(0.7);
    expect(p.band).toBe('reduced');
    expect(p.requiresHumanReview).toBe(false);
    expect(p.requiresProctoredSession).toBe(false);
    expect(p.evidenceWeight).toBe(0.5);
  });

  it('is monotone: a higher score never yields a worse outcome', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (a, b) => {
          const [lo, hi] = a <= b ? [a, b] : [b, a];
          expect(applyPolicy(hi).evidenceWeight).toBeGreaterThanOrEqual(
            applyPolicy(lo).evidenceWeight,
          );
        },
      ),
    );
  });

  it('reserves human review for the lowest band only', () => {
    expect(applyPolicy(0.9).requiresHumanReview).toBe(false);
    expect(applyPolicy(0.7).requiresHumanReview).toBe(false);
    expect(applyPolicy(0.5).requiresHumanReview).toBe(false);
    expect(applyPolicy(0.2).requiresHumanReview).toBe(true);
  });
});

describe('responseVectorSimilarity', () => {
  const r = (itemId: string, chosen: string, isCorrect: boolean) => ({ itemId, chosen, isCorrect });

  it('reports zero when there are too few shared errors to be diagnostic', () => {
    const a = [r('1', 'A', false), r('2', 'B', false)];
    const b = [r('1', 'A', false), r('2', 'B', false)];
    expect(responseVectorSimilarity(a, b)).toBe(0);
  });

  it('detects identical wrong answers across many shared errors', () => {
    const a = Array.from({ length: 10 }, (_, i) => r(`${i}`, 'C', false));
    const b = Array.from({ length: 10 }, (_, i) => r(`${i}`, 'C', false));
    expect(responseVectorSimilarity(a, b)).toBe(1);
  });

  it('ignores agreement on correct answers, which carries no information', () => {
    const a = Array.from({ length: 20 }, (_, i) => r(`${i}`, 'A', true));
    const b = Array.from({ length: 20 }, (_, i) => r(`${i}`, 'A', true));
    expect(responseVectorSimilarity(a, b)).toBe(0);
  });

  it('reports low similarity for independent wrong answers', () => {
    const a = Array.from({ length: 12 }, (_, i) => r(`${i}`, 'B', false));
    const b = Array.from({ length: 12 }, (_, i) => r(`${i}`, i % 4 === 0 ? 'B' : 'D', false));
    expect(responseVectorSimilarity(a, b)).toBeLessThan(0.4);
  });

  it('stays within [0,1]', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            itemId: fc.string({ minLength: 1, maxLength: 3 }),
            chosen: fc.constantFrom('A', 'B', 'C', 'D', 'E'),
            isCorrect: fc.boolean(),
          }),
          { maxLength: 40 },
        ),
        fc.array(
          fc.record({
            itemId: fc.string({ minLength: 1, maxLength: 3 }),
            chosen: fc.constantFrom('A', 'B', 'C', 'D', 'E'),
            isCorrect: fc.boolean(),
          }),
          { maxLength: 40 },
        ),
        (a, b) => {
          const s = responseVectorSimilarity(a, b);
          expect(s).toBeGreaterThanOrEqual(0);
          expect(s).toBeLessThanOrEqual(1);
        },
      ),
    );
  });
});

describe('countPatternInversions', () => {
  it('finds no inversions in a monotone performance', () => {
    const responses = [
      { conceptId: 'x', difficulty: -1, isCorrect: true },
      { conceptId: 'x', difficulty: 0, isCorrect: true },
      { conceptId: 'x', difficulty: 2, isCorrect: false },
    ];
    expect(countPatternInversions(responses)).toBe(0);
  });

  it('flags a hard success alongside multiple easy failures', () => {
    const responses = [
      { conceptId: 'x', difficulty: -1.5, isCorrect: false },
      { conceptId: 'x', difficulty: -1.2, isCorrect: false },
      { conceptId: 'x', difficulty: 2.0, isCorrect: true },
    ];
    expect(countPatternInversions(responses)).toBe(1);
  });

  it('ignores concepts with too few observations', () => {
    const responses = [
      { conceptId: 'x', difficulty: -2, isCorrect: false },
      { conceptId: 'x', difficulty: 2, isCorrect: true },
    ];
    expect(countPatternInversions(responses)).toBe(0);
  });

  it('never reports more inversions than responses', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            conceptId: fc.constantFrom('a', 'b', 'c'),
            difficulty: fc.double({ min: -3, max: 3, noNaN: true }),
            isCorrect: fc.boolean(),
          }),
          { maxLength: 60 },
        ),
        (responses) => {
          expect(countPatternInversions(responses)).toBeLessThanOrEqual(responses.length);
        },
      ),
    );
  });
});
