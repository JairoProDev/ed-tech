import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  adjustIntervalForTarget,
  RETENTION_BOUNDS,
  shouldMaintain,
  targetRetention,
  type RetentionContext,
} from './retention-policy.js';

const base = (over: Partial<RetentionContext> = {}): RetentionContext => ({
  objective: 'exam_peak',
  daysToTarget: 90,
  conceptExpectedPoints: 4,
  totalPoints: 200,
  ...over,
});

describe('targetRetention', () => {
  it('always stays within the declared bounds', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('exam_peak' as const, 'durable' as const, 'progression' as const),
        fc.option(fc.integer({ min: -10, max: 2000 }), { nil: null }),
        fc.double({ min: 0, max: 60, noNaN: true }),
        fc.double({ min: 1, max: 1000, noNaN: true }),
        fc.integer({ min: 0, max: 50 }),
        fc.boolean(),
        (objective, daysToTarget, points, total, dependents, safety) => {
          const r = targetRetention({
            objective,
            daysToTarget,
            conceptExpectedPoints: points,
            totalPoints: total,
            dependentConceptCount: dependents,
            safetyCritical: safety,
          });
          expect(r).toBeGreaterThanOrEqual(RETENTION_BOUNDS.min);
          expect(r).toBeLessThanOrEqual(RETENTION_BOUNDS.max);
        },
      ),
    );
  });

  it('raises the target as an exam approaches', () => {
    const far = targetRetention(base({ daysToTarget: 200 }));
    const mid = targetRetention(base({ daysToTarget: 60 }));
    const near = targetRetention(base({ daysToTarget: 20 }));
    const imminent = targetRetention(base({ daysToTarget: 3 }));

    expect(mid).toBeGreaterThan(far);
    expect(near).toBeGreaterThan(mid);
    expect(imminent).toBeGreaterThan(near);
  });

  it('holds a flat, high target under the durable objective regardless of date', () => {
    const a = targetRetention(base({ objective: 'durable', daysToTarget: 5 }));
    const b = targetRetention(base({ objective: 'durable', daysToTarget: 900 }));
    expect(a).toBeCloseTo(b, 10);
    expect(a).toBeGreaterThanOrEqual(0.9);
  });

  it('ignores exam weight under the durable objective', () => {
    // A medical concept that is rarely examined must not be allowed to decay.
    const rare = targetRetention(
      base({ objective: 'durable', conceptExpectedPoints: 0.1, totalPoints: 500 }),
    );
    const common = targetRetention(
      base({ objective: 'durable', conceptExpectedPoints: 40, totalPoints: 500 }),
    );
    expect(rare).toBeCloseTo(common, 10);
  });

  it('weights high-yield concepts higher under exam_peak', () => {
    const lowYield = targetRetention(base({ conceptExpectedPoints: 1 }));
    const highYield = targetRetention(base({ conceptExpectedPoints: 16 }));
    expect(highYield).toBeGreaterThan(lowYield);
  });

  it('raises the target for structurally foundational concepts', () => {
    const leaf = targetRetention(base({ dependentConceptCount: 0 }));
    const foundational = targetRetention(base({ dependentConceptCount: 20 }));
    expect(foundational).toBeGreaterThan(leaf);
  });

  it('enforces the safety-critical floor whatever the arithmetic says', () => {
    const r = targetRetention(
      base({
        objective: 'exam_peak',
        daysToTarget: 900,
        conceptExpectedPoints: 0,
        totalPoints: 1000,
        safetyCritical: true,
      }),
    );
    expect(r).toBeGreaterThanOrEqual(RETENTION_BOUNDS.safetyCriticalFloor);
  });
});

describe('shouldMaintain', () => {
  it('never abandons anything under the durable objective', () => {
    expect(
      shouldMaintain(base({ objective: 'durable', conceptExpectedPoints: 0, totalPoints: 1000 })),
    ).toBe(true);
  });

  it('abandons negligible-weight leaf concepts under exam_peak', () => {
    expect(
      shouldMaintain(
        base({ conceptExpectedPoints: 0.1, totalPoints: 1000, dependentConceptCount: 0 }),
      ),
    ).toBe(false);
  });

  it('never abandons a safety-critical concept', () => {
    expect(
      shouldMaintain(
        base({ conceptExpectedPoints: 0, totalPoints: 1000, safetyCritical: true }),
      ),
    ).toBe(true);
  });

  it('never abandons a concept other concepts depend on', () => {
    expect(
      shouldMaintain(
        base({ conceptExpectedPoints: 0, totalPoints: 1000, dependentConceptCount: 3 }),
      ),
    ).toBe(true);
  });
});

describe('adjustIntervalForTarget', () => {
  it('pulls a review back so it lands before the exam', () => {
    const adjusted = adjustIntervalForTarget(120, 30, 'exam_peak');
    expect(adjusted).toBeLessThan(30);
    expect(adjusted).toBeGreaterThan(0);
  });

  it('leaves intervals that already land before the exam untouched', () => {
    expect(adjustIntervalForTarget(10, 30, 'exam_peak')).toBe(10);
  });

  it('does not adjust under non-exam objectives', () => {
    expect(adjustIntervalForTarget(400, 30, 'durable')).toBe(400);
    expect(adjustIntervalForTarget(400, 30, 'progression')).toBe(400);
  });

  it('never schedules a review after the exam under exam_peak', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.1, max: 2000, noNaN: true }),
        fc.integer({ min: 1, max: 500 }),
        (interval, daysToTarget) => {
          const adjusted = adjustIntervalForTarget(interval, daysToTarget, 'exam_peak');
          expect(adjusted).toBeLessThanOrEqual(Math.max(interval, daysToTarget));
        },
      ),
    );
  });
});
