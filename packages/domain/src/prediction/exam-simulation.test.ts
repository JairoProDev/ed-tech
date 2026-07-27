import { describe, expect, it } from 'vitest';
import { predictExamOutcome, predictWithCompletedPlan, type PredictionInput } from './exam-simulation.js';
import { emptyMasteryState, type ExamBlueprint, type MasteryState, type ProgramConcept } from '../types.js';

const blueprint: ExamBlueprint = {
  totalItems: 100,
  durationMin: 120,
  optionsPerItem: 5,
  scoring: { correct: 20, wrong: -1.125, blank: 0 },
  sections: [
    { subject: 'matematica', items: 50, conceptTags: ['algebra'] },
    { subject: 'fisica', items: 50, conceptTags: ['mecanica'] },
  ],
};

const programConcepts = (): ReadonlyMap<string, ProgramConcept> =>
  new Map([
    ['m1', { conceptId: 'm1', subject: 'matematica', topic: null, examFrequency: 25, expectedPoints: 8 }],
    ['m2', { conceptId: 'm2', subject: 'matematica', topic: null, examFrequency: 25, expectedPoints: 8 }],
    ['f1', { conceptId: 'f1', subject: 'fisica', topic: null, examFrequency: 50, expectedPoints: 10 }],
  ]);

const mastered = (id: string, mastery: number, stability = 200): MasteryState => ({
  ...emptyMasteryState(id),
  mastery,
  stability,
  lastReviewAt: new Date('2026-07-27T00:00:00Z'),
  evidenceCount: 50,
  verifiedCount: 20,
});

const input = (over: Partial<PredictionInput> = {}): PredictionInput => ({
  blueprint,
  mastery: new Map(),
  programConcepts: programConcepts(),
  daysToExam: 60,
  historicalCutoff: 1000,
  now: new Date('2026-07-27T00:00:00Z'),
  runs: 600,
  seed: 'test',
  ...over,
});

describe('predictExamOutcome', () => {
  it('is deterministic for the same seed — a refresh must not change the forecast', () => {
    const a = predictExamOutcome(input());
    const b = predictExamOutcome(input());
    expect(a.p50).toBe(b.p50);
    expect(a.admissionProbability).toBe(b.admissionProbability);
  });

  it('orders the percentiles correctly', () => {
    const r = predictExamOutcome(input());
    expect(r.p10).toBeLessThanOrEqual(r.p50);
    expect(r.p50).toBeLessThanOrEqual(r.p90);
  });

  it('predicts near the guessing floor for a learner with no evidence', () => {
    const r = predictExamOutcome(input());
    // 100 items, 20% guessed correct: ~20 correct * 20 - 80 * 1.125 = ~310
    expect(r.p50).toBeGreaterThan(200);
    expect(r.p50).toBeLessThan(450);
    expect(r.coverage).toBe(0);
    expect(r.unmeasuredConcepts).toBe(3);
  });

  it('predicts a much higher score for a well-prepared learner', () => {
    const mastery = new Map([
      ['m1', mastered('m1', 0.95)],
      ['m2', mastered('m2', 0.95)],
      ['f1', mastered('f1', 0.95)],
    ]);
    const weak = predictExamOutcome(input());
    const strong = predictExamOutcome(input({ mastery }));
    expect(strong.p50).toBeGreaterThan(weak.p50 * 2);
    expect(strong.coverage).toBe(1);
  });

  it('penalises a distant exam date through forgetting', () => {
    const mastery = new Map([
      ['m1', mastered('m1', 0.95, 20)],
      ['m2', mastered('m2', 0.95, 20)],
      ['f1', mastered('f1', 0.95, 20)],
    ]);
    const soon = predictExamOutcome(input({ mastery, daysToExam: 1 }));
    const distant = predictExamOutcome(input({ mastery, daysToExam: 365 }));
    // Same knowledge today, but a year of forgetting between now and the exam.
    expect(distant.p50).toBeLessThan(soon.p50);
  });

  it('returns a null admission probability when no cutoff is known', () => {
    expect(predictExamOutcome(input({ historicalCutoff: null })).admissionProbability).toBeNull();
  });

  it('computes admission probability within [0,1]', () => {
    const r = predictExamOutcome(input({ historicalCutoff: 1200 }));
    expect(r.admissionProbability!).toBeGreaterThanOrEqual(0);
    expect(r.admissionProbability!).toBeLessThanOrEqual(1);
  });

  it('ranks concepts by marginal points available, not by weakness alone', () => {
    const mastery = new Map([
      // m1 is weakest but low frequency; f1 is stronger but appears twice as often.
      ['m1', mastered('m1', 0.3)],
      ['m2', mastered('m2', 0.9)],
      ['f1', mastered('f1', 0.5)],
    ]);
    const r = predictExamOutcome(input({ mastery }));
    expect(r.topGains[0]!.conceptId).toBe('f1');
  });

  it('reports evidence coverage so the UI can hedge a thin forecast', () => {
    const mastery = new Map([['m1', mastered('m1', 0.9)]]);
    const r = predictExamOutcome(input({ mastery }));
    expect(r.coverage).toBeCloseTo(1 / 3, 3);
  });

  it('treats an unmapped exam subject as pure guessing rather than skipping it', () => {
    const withGap: ExamBlueprint = {
      ...blueprint,
      sections: [...blueprint.sections, { subject: 'quimica', items: 20, conceptTags: [] }],
      totalItems: 120,
    };
    const r = predictExamOutcome(input({ blueprint: withGap }));
    expect(Number.isFinite(r.p50)).toBe(true);
    expect(r.maxScore).toBe(120 * 20);
  });

  it('rejects a non-positive run count', () => {
    expect(() => predictExamOutcome(input({ runs: 0 }))).toThrow(RangeError);
  });
});

describe('predictWithCompletedPlan', () => {
  it('forecasts a higher score than the status quo', () => {
    const mastery = new Map([
      ['m1', mastered('m1', 0.4)],
      ['m2', mastered('m2', 0.4)],
      ['f1', mastered('f1', 0.4)],
    ]);
    const now = predictExamOutcome(input({ mastery }));
    const planned = predictWithCompletedPlan(input({ mastery }), {
      plannedConceptIds: new Set(['m1', 'm2', 'f1']),
    });
    expect(planned.p50).toBeGreaterThan(now.p50);
  });

  it('does not promise perfection — the gain is bounded by the closure rate', () => {
    const mastery = new Map([['m1', mastered('m1', 0.0)]]);
    const planned = predictWithCompletedPlan(input({ mastery }), {
      plannedConceptIds: new Set(['m1']),
      gapClosureRate: 0.7,
    });
    const perfect = predictWithCompletedPlan(input({ mastery }), {
      plannedConceptIds: new Set(['m1']),
      gapClosureRate: 1.0,
    });
    expect(planned.p50).toBeLessThan(perfect.p50);
  });

  it('rejects an out-of-range closure rate', () => {
    expect(() =>
      predictWithCompletedPlan(input(), { plannedConceptIds: new Set(), gapClosureRate: 1.5 }),
    ).toThrow(RangeError);
  });

  it('leaves unplanned concepts untouched', () => {
    const mastery = new Map([
      ['m1', mastered('m1', 0.2)],
      ['m2', mastered('m2', 0.2)],
      ['f1', mastered('f1', 0.2)],
    ]);
    const partial = predictWithCompletedPlan(input({ mastery }), {
      plannedConceptIds: new Set(['m1']),
    });
    const full = predictWithCompletedPlan(input({ mastery }), {
      plannedConceptIds: new Set(['m1', 'm2', 'f1']),
    });
    expect(full.p50).toBeGreaterThan(partial.p50);
  });
});
