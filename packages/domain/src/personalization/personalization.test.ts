import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  assertNotStyleBased,
  buildLearnerModel,
  LearningStyleError,
  rankExplanationsForLearner,
  shapeSession,
  type BehaviourObservations,
  type LearnerModel,
  type RankableExplanation,
} from './learner-model.js';

const sessions = (count: number, over: Partial<BehaviourObservations['sessions'][number]> = {}) =>
  Array.from({ length: count }, (_, i) => ({
    startedAtHourUtc: 14,
    itemsAnswered: 20,
    accuracy: 0.75,
    durationMs: 900_000,
    abandoned: false,
    failuresBeforeAbandon: null,
    ...over,
  }));

const obs = (over: Partial<BehaviourObservations> = {}): BehaviourObservations => ({
  userId: 'u1',
  sessions: sessions(10),
  meanItemTimeMs: 45_000,
  calibrationBias: 0,
  formatEvidence: [],
  masteryGainPerItem: 0.02,
  populationMasteryGainPerItem: 0.02,
  ...over,
});

describe('the learning-styles guard', () => {
  it('rejects every common formulation of the neuromyth', () => {
    const attempts = [
      'visual learner',
      'auditory learner',
      'kinaesthetic learner',
      'kinesthetic learner',
      'VARK',
      'learning style',
      'match to learning styles',
      'estilo de aprendizaje',
      'aprendiz visual',
    ];
    for (const attempt of attempts) {
      expect(() => assertNotStyleBased(attempt)).toThrow(LearningStyleError);
    }
  });

  it('is case-insensitive, so a capitalised attempt does not slip through', () => {
    expect(() => assertNotStyleBased('Visual Learner Preference')).toThrow(LearningStyleError);
  });

  it('carries the evidence in the error, so the next person learns why', () => {
    try {
      assertNotStyleBased('learning style');
      expect.unreachable('should have thrown');
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toContain('neuromyth');
      expect(message).toContain('meta-analysis');
      expect(message).toContain('docs/learning-science');
    }
  });

  it('permits legitimate descriptors', () => {
    for (const ok of [
      'prior knowledge',
      'measured causal effectiveness',
      'observed session length',
      'calibration bias',
      'format chosen when offered',
    ]) {
      expect(() => assertNotStyleBased(ok)).not.toThrow();
    }
  });
});

describe('learner model', () => {
  it('measures pace rather than assuming it', () => {
    const fast = buildLearnerModel(obs({ meanItemTimeMs: 20_000 }));
    const slow = buildLearnerModel(obs({ meanItemTimeMs: 90_000 }));
    expect(fast.secondsPerItem).toBeLessThan(slow.secondsPerItem);
  });

  it('infers sustainable session length from where accuracy actually holds', () => {
    const short = buildLearnerModel(obs({ sessions: sessions(10, { itemsAnswered: 8 }) }));
    const long = buildLearnerModel(obs({ sessions: sessions(10, { itemsAnswered: 60 }) }));
    expect(long.sustainableSessionLength).toBeGreaterThan(short.sustainableSessionLength);
  });

  it('falls back to a safe default before there is enough evidence', () => {
    const model = buildLearnerModel(obs({ sessions: sessions(2) }));
    expect(model.sustainableSessionLength).toBe(20);
  });

  it('finds hours where the learner measurably performs better', () => {
    const mixed = [
      ...sessions(5, { startedAtHourUtc: 8, accuracy: 0.9 }),
      ...sessions(8, { startedAtHourUtc: 22, accuracy: 0.55 }),
    ];
    const model = buildLearnerModel(obs({ sessions: mixed }));
    expect(model.productiveHours).toContain(8);
    expect(model.productiveHours).not.toContain(22);
  });

  it('trusts an overconfident learner less with their own study choices', () => {
    // Overconfidence causes learners to skip exactly what they most need.
    const calibrated = buildLearnerModel(obs({ calibrationBias: 0 }));
    const overconfident = buildLearnerModel(obs({ calibrationBias: 0.3 }));
    expect(overconfident.selfDirectionTrust).toBeLessThan(calibrated.selfDirectionTrust);
  });

  it('penalises overconfidence more than underconfidence', () => {
    const over = buildLearnerModel(obs({ calibrationBias: 0.2 }));
    const under = buildLearnerModel(obs({ calibrationBias: -0.2 }));
    expect(over.selfDirectionTrust).toBeLessThan(under.selfDirectionTrust);
  });

  it('learns frustration tolerance from actual abandonment', () => {
    const quitsEarly = buildLearnerModel(
      obs({
        sessions: sessions(6, { abandoned: true, failuresBeforeAbandon: 2 }),
      }),
    );
    const persists = buildLearnerModel(
      obs({
        sessions: sessions(6, { abandoned: true, failuresBeforeAbandon: 8 }),
      }),
    );
    expect(quitsEarly.frustrationTolerance).toBeLessThan(persists.frustrationTolerance);
  });

  it('produces sane values for arbitrary observations', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 100 }),
        fc.integer({ min: 1000, max: 600_000 }),
        fc.double({ min: -1, max: 1, noNaN: true }),
        (sessionCount, itemTime, bias) => {
          const model = buildLearnerModel(
            obs({
              sessions: sessions(sessionCount),
              meanItemTimeMs: itemTime,
              calibrationBias: bias,
            }),
          );
          expect(model.secondsPerItem).toBeGreaterThanOrEqual(5);
          expect(model.sustainableSessionLength).toBeGreaterThanOrEqual(5);
          expect(model.selfDirectionTrust).toBeGreaterThanOrEqual(0.2);
          expect(model.selfDirectionTrust).toBeLessThanOrEqual(1);
        },
      ),
    );
  });
});

describe('session shaping', () => {
  const model = (over: Partial<LearnerModel> = {}): LearnerModel => ({
    userId: 'u1',
    secondsPerItem: 45,
    sustainableSessionLength: 25,
    productiveHours: [8, 9],
    calibrationBias: 0,
    selfDirectionTrust: 0.8,
    formatPreferences: [],
    learningRate: 1,
    frustrationTolerance: 4,
    observationCount: 20,
    ...over,
  });

  it('respects the time available', () => {
    const short = shapeSession(model(), {
      availableMinutes: 5,
      currentHourUtc: 12,
      dueConceptCount: 10,
    });
    expect(short.targetItems).toBeLessThanOrEqual(7);
  });

  it('never exceeds what this learner can sustain', () => {
    const plenty = shapeSession(model({ sustainableSessionLength: 12 }), {
      availableMinutes: 300,
      currentHourUtc: 12,
      dueConceptCount: 50,
    });
    expect(plenty.targetItems).toBeLessThanOrEqual(12);
  });

  it('front-loads difficulty during measured productive hours', () => {
    expect(
      shapeSession(model(), { availableMinutes: 30, currentHourUtc: 8, dueConceptCount: 5 })
        .frontLoadDifficulty,
    ).toBe(true);
    expect(
      shapeSession(model(), { availableMinutes: 30, currentHourUtc: 23, dueConceptCount: 5 })
        .frontLoadDifficulty,
    ).toBe(false);
  });

  it('explains itself in terms of measured facts', () => {
    const shape = shapeSession(model(), {
      availableMinutes: 10,
      currentHourUtc: 12,
      dueConceptCount: 5,
    });
    expect(shape.rationale).toContain('measured pace');
  });

  it("sets the intervention threshold below this learner's own tolerance", () => {
    const shape = shapeSession(model({ frustrationTolerance: 6 }), {
      availableMinutes: 30,
      currentHourUtc: 12,
      dueConceptCount: 5,
    });
    expect(shape.interventionThreshold).toBe(5);
  });
});

describe('explanation ranking', () => {
  const model: LearnerModel = {
    userId: 'u1',
    secondsPerItem: 45,
    sustainableSessionLength: 25,
    productiveHours: [],
    calibrationBias: 0,
    selfDirectionTrust: 0.8,
    formatPreferences: [
      {
        format: 'video',
        timesChosen: 9,
        timesOffered: 10,
        observedMasteryGain: 0.9,
        sampleSize: 10,
      },
      {
        format: 'text',
        timesChosen: 1,
        timesOffered: 10,
        observedMasteryGain: 0.1,
        sampleSize: 10,
      },
    ],
    learningRate: 1,
    frustrationTolerance: 4,
    observationCount: 20,
  };

  const explanation = (
    id: string,
    format: RankableExplanation['format'],
    va: number | null,
    se: number | null,
    n: number,
  ): RankableExplanation => ({
    id,
    format,
    stratumValueAdded: va,
    stratumValueAddedSe: se,
    stratumSampleSize: n,
  });

  it('ranks by measured causal effect above declared preference', () => {
    // The learner overwhelmingly chooses video. The text explanation is
    // causally better. Evidence wins — preference is a tie-break, not a router.
    const ranked = rankExplanationsForLearner(
      [explanation('vid', 'video', 0.02, 0.01, 200), explanation('txt', 'text', 0.25, 0.02, 200)],
      model,
    );
    expect(ranked[0]!.id).toBe('txt');
  });

  it('uses declared preference only to break a causal tie', () => {
    const ranked = rankExplanationsForLearner(
      [explanation('txt', 'text', 0.2, 0.02, 200), explanation('vid', 'video', 0.2, 0.02, 200)],
      model,
    );
    expect(ranked[0]!.id).toBe('vid');
  });

  it('ranks on the conservative bound, not the point estimate', () => {
    const ranked = rankExplanationsForLearner(
      [explanation('noisy', 'text', 0.4, 0.35, 200), explanation('solid', 'text', 0.2, 0.02, 200)],
      model,
    );
    expect(ranked[0]!.id).toBe('solid');
  });

  it('gives unmeasured content standing so it can become measurable', () => {
    const ranked = rankExplanationsForLearner(
      [
        explanation('proven-useless', 'text', 0.0, 0.005, 500),
        explanation('new', 'text', null, null, 0),
      ],
      model,
    );
    expect(ranked[0]!.id).toBe('new');
  });

  it('is deterministic, so ordering does not churn between requests', () => {
    const candidates = [
      explanation('a', 'text', null, null, 0),
      explanation('b', 'video', null, null, 0),
      explanation('c', 'audio', null, null, 0),
    ];
    const first = rankExplanationsForLearner(candidates, model).map((e) => e.id);
    for (let i = 0; i < 10; i++) {
      expect(rankExplanationsForLearner(candidates, model).map((e) => e.id)).toEqual(first);
    }
  });
});
