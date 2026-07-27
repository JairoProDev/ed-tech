import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  estimateCognitiveLoad,
  fadeWorkedExample,
  inferElementInteractivity,
  SCAFFOLD_ORDER,
  selectScaffold,
  type ScaffoldContext,
  type WorkedExampleStep,
} from './scaffolding.js';
import {
  assessFidelity,
  PF_AGE_FLOOR,
  selectSequence,
  type ProductiveFailureContext,
} from './productive-failure.js';
import {
  assessCalibration,
  selectElaborationPrompt,
  shouldPretest,
  shouldRequestConfidence,
  type CalibrationObservation,
} from './metacognition.js';
import { emptyMasteryState, type MasteryState } from '../types.js';

const mastery = (m: number, se = 0.06): MasteryState => ({
  ...emptyMasteryState('c1'),
  mastery: m,
  masterySe: se,
  evidenceCount: 40,
});

const scaffoldCtx = (over: Partial<ScaffoldContext> = {}): ScaffoldContext => ({
  mastery: mastery(0.5),
  elementInteractivity: 4,
  consecutiveFailures: 0,
  learnerRequest: null,
  ...over,
});

describe('scaffolding — expertise reversal', () => {
  it('gives a novice a fully worked example', () => {
    expect(selectScaffold(scaffoldCtx({ mastery: mastery(0.05) })).level).toBe('worked_example');
  });

  it('withdraws support as mastery grows — the guidance-fading effect', () => {
    const levels = [0.05, 0.3, 0.5, 0.7, 0.95].map(
      (m) => selectScaffold(scaffoldCtx({ mastery: mastery(m) })).supportFraction,
    );
    for (let i = 1; i < levels.length; i++) {
      expect(levels[i]!).toBeLessThan(levels[i - 1]!);
    }
  });

  it('gives an expert no scaffolding, because it would harm them', () => {
    expect(selectScaffold(scaffoldCtx({ mastery: mastery(0.95) })).level).toBe('assessment');
  });

  it('scaffolds MORE when the estimate is imprecise, never less', () => {
    // The two errors do not cost the same: over-supporting wastes time,
    // under-supporting produces failure at the point learners quit.
    const confident = selectScaffold(scaffoldCtx({ mastery: mastery(0.7, 0.04) }));
    const uncertain = selectScaffold(scaffoldCtx({ mastery: mastery(0.7, 0.35) }));

    expect(uncertain.supportFraction).toBeGreaterThan(confident.supportFraction);
    expect(uncertain.uncertaintyDriven).toBe(true);
    expect(uncertain.rationale).toContain('not have enough evidence');
  });

  it('holds support longer for high element interactivity', () => {
    const simple = selectScaffold(scaffoldCtx({ elementInteractivity: 2 }));
    const complex = selectScaffold(scaffoldCtx({ elementInteractivity: 9 }));
    expect(complex.supportFraction).toBeGreaterThan(simple.supportFraction);
  });

  it('escalates support after repeated failure and blames the system, not the learner', () => {
    const struggling = selectScaffold(scaffoldCtx({ consecutiveFailures: 3 }));
    expect(struggling.supportFraction).toBeGreaterThan(
      selectScaffold(scaffoldCtx({ consecutiveFailures: 0 })).supportFraction,
    );
    expect(struggling.rationale).toContain('not you failing');
  });

  it('always honours a request for more support', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1, noNaN: true }), (m) => {
        const base = selectScaffold(scaffoldCtx({ mastery: mastery(m) }));
        const asked = selectScaffold(
          scaffoldCtx({ mastery: mastery(m), learnerRequest: 'more_support' }),
        );
        expect(asked.supportFraction).toBeGreaterThanOrEqual(base.supportFraction);
      }),
    );
  });

  it('refuses to strip support from a learner who has not earned it', () => {
    // Autonomy matters, but not at the cost of competence — the two needs are
    // not tradeable.
    const novice = selectScaffold(
      scaffoldCtx({ mastery: mastery(0.05), learnerRequest: 'less_support' }),
    );
    expect(novice.level).toBe('worked_example');
  });

  it('always returns a valid level', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: 0, max: 0.5, noNaN: true }),
        fc.integer({ min: 1, max: 10 }),
        fc.integer({ min: 0, max: 8 }),
        (m, se, ei, failures) => {
          const d = selectScaffold(
            scaffoldCtx({
              mastery: mastery(m, se),
              elementInteractivity: ei,
              consecutiveFailures: failures,
            }),
          );
          expect(SCAFFOLD_ORDER).toContain(d.level);
          expect(d.supportFraction).toBeGreaterThanOrEqual(0);
          expect(d.supportFraction).toBeLessThanOrEqual(1);
        },
      ),
    );
  });
});

describe('cognitive load', () => {
  const inputs = (over = {}) => ({
    elementInteractivity: 5,
    masteryOfConcept: 0.3,
    simultaneousRepresentations: 2,
    splitAttention: false,
    redundantContent: false,
    scaffoldSupport: 0.5,
    ...over,
  });

  it('reduces intrinsic load as expertise builds a schema', () => {
    const novice = estimateCognitiveLoad(inputs({ masteryOfConcept: 0 }));
    const expert = estimateCognitiveLoad(inputs({ masteryOfConcept: 1 }));
    expect(expert.intrinsic).toBeLessThan(novice.intrinsic);
  });

  it('charges split attention and redundancy as extraneous load', () => {
    const clean = estimateCognitiveLoad(inputs());
    const messy = estimateCognitiveLoad(inputs({ splitAttention: true, redundantContent: true }));
    expect(messy.extraneous).toBeGreaterThan(clean.extraneous);
    expect(messy.recommendation).toContain('split attention');
  });

  it('treats scaffolding as extraneous load once the learner has outgrown it', () => {
    // The redundancy effect: this IS expertise reversal expressed as load.
    const supported = estimateCognitiveLoad(inputs({ masteryOfConcept: 0.9, scaffoldSupport: 1 }));
    const faded = estimateCognitiveLoad(inputs({ masteryOfConcept: 0.9, scaffoldSupport: 0 }));
    expect(supported.extraneous).toBeGreaterThan(faded.extraneous);
  });

  it('flags overload and recommends segmenting when intrinsic load alone is too high', () => {
    const overloaded = estimateCognitiveLoad(
      inputs({ elementInteractivity: 10, masteryOfConcept: 0 }),
    );
    expect(overloaded.overloaded).toBe(true);
    expect(overloaded.recommendation).toContain('segmented');
  });

  it('infers element interactivity from graph structure, not from an author', () => {
    const simple = inferElementInteractivity({
      prerequisiteCount: 0,
      medianTimeToMasteryMin: 10,
      meanItemTimeMs: 20000,
    });
    const complex = inferElementInteractivity({
      prerequisiteCount: 5,
      medianTimeToMasteryMin: 120,
      meanItemTimeMs: 180000,
    });
    expect(complex).toBeGreaterThan(simple);
    expect(complex).toBeLessThanOrEqual(10);
  });
});

describe('worked example fading', () => {
  const steps: WorkedExampleStep[] = Array.from({ length: 5 }, (_, i) => ({
    index: i,
    statement: `step ${i}`,
    justification: `because ${i}`,
    faded: false,
  }));

  it('fades backward — last steps first', () => {
    // Removing the final steps creates a success experience rather than a wall.
    const faded = fadeWorkedExample(steps, 'completion_problem');
    expect(faded[0]!.faded).toBe(false);
    expect(faded[faded.length - 1]!.faded).toBe(true);
  });

  it('shows everything at worked_example and nothing at assessment', () => {
    expect(fadeWorkedExample(steps, 'worked_example').every((s) => !s.faded)).toBe(true);
    expect(fadeWorkedExample(steps, 'assessment').every((s) => s.faded)).toBe(true);
  });

  it('handles an empty example', () => {
    expect(fadeWorkedExample([], 'faded_guidance')).toEqual([]);
  });
});

describe('productive failure — the moderators', () => {
  const pfCtx = (over: Partial<ProductiveFailureContext> = {}): ProductiveFailureContext => ({
    learnerAgeYears: 17,
    conceptType: 'domain_specific',
    mastery: mastery(0.2),
    prerequisiteReadiness: 0.7,
    daysToTarget: 90,
    recentFailureStreak: 0,
    ...over,
  });

  it('uses productive failure for an older learner on domain-specific content', () => {
    const d = selectSequence(pfCtx());
    expect(d.sequence).toBe('problem_then_instruction');
    expect(d.expectedEffectSize).toBeCloseTo(0.36, 2);
  });

  it('REFUSES for young children, where the evidence reverses', () => {
    // This is the most important test in the module. Applying PS-I uniformly
    // would harm our youngest users.
    for (const age of [7, 8, 9, 10, 11]) {
      const d = selectSequence(pfCtx({ learnerAgeYears: age }));
      expect(d.sequence).toBe('instruction_then_problem');
      expect(d.blockedBy).toBe('learner_age');
    }
  });

  it('refuses when age is unknown, erring toward the safe direction', () => {
    const d = selectSequence(pfCtx({ learnerAgeYears: null }));
    expect(d.sequence).toBe('instruction_then_problem');
    expect(d.blockedBy).toBe('unknown_age');
  });

  it('refuses for domain-general skills', () => {
    const d = selectSequence(pfCtx({ conceptType: 'domain_general' }));
    expect(d.sequence).toBe('instruction_then_problem');
    expect(d.blockedBy).toBe('domain_general_skill');
  });

  it('refuses without enough prior knowledge to struggle productively', () => {
    const d = selectSequence(pfCtx({ prerequisiteReadiness: 0.2 }));
    expect(d.blockedBy).toBe('insufficient_prior_knowledge');
  });

  it('refuses under time pressure, when transfer is no longer the right trade', () => {
    const d = selectSequence(pfCtx({ daysToTarget: 5 }));
    expect(d.blockedBy).toBe('time_pressure');
  });

  it('refuses when the learner is already on a losing run', () => {
    const d = selectSequence(pfCtx({ recentFailureStreak: 4 }));
    expect(d.blockedBy).toBe('failure_streak');
  });

  it('refuses when the learner already has a schema', () => {
    const d = selectSequence(pfCtx({ mastery: mastery(0.85) }));
    expect(d.blockedBy).toBe('already_competent');
  });

  it('defaults to direct instruction across arbitrary inputs', () => {
    // The asymmetry is deliberate: wrongly choosing PS-I is much worse than
    // wrongly choosing I-PS.
    let pfCount = 0;
    let total = 0;
    fc.assert(
      fc.property(
        fc.option(fc.integer({ min: 6, max: 60 }), { nil: null }),
        fc.constantFrom('domain_specific' as const, 'domain_general' as const),
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.option(fc.integer({ min: 0, max: 400 }), { nil: null }),
        fc.integer({ min: 0, max: 6 }),
        (age, type, readiness, days, streak) => {
          total++;
          const d = selectSequence(
            pfCtx({
              learnerAgeYears: age,
              conceptType: type,
              prerequisiteReadiness: readiness,
              daysToTarget: days,
              recentFailureStreak: streak,
            }),
          );
          if (d.sequence === 'problem_then_instruction') {
            pfCount++;
            // Whenever it DOES fire, every precondition must hold.
            expect(age).not.toBeNull();
            expect(age!).toBeGreaterThanOrEqual(PF_AGE_FLOOR);
            expect(type).toBe('domain_specific');
            expect(readiness).toBeGreaterThanOrEqual(0.5);
            expect(streak).toBeLessThan(3);
          }
        },
      ),
    );
    expect(pfCount).toBeLessThan(total * 0.5);
  });
});

describe('productive failure — design fidelity', () => {
  const design = (over = {}) => ({
    affordsMultipleRepresentations: true,
    contrastsLearnerAttempt: true,
    capturesAttempts: true,
    framesFailureAsExpected: true,
    ...over,
  });

  it('claims the high-fidelity effect size for a complete design', () => {
    const r = assessFidelity(design());
    expect(r.fidelity).toBe(1);
    expect(r.expectedEffectSize).toBeCloseTo(0.58, 2);
    expect(r.usable).toBe(true);
  });

  it('claims NO effect when the contrast step is missing', () => {
    // Presenting the right answer afterwards discards the entire mechanism.
    const r = assessFidelity(design({ contrastsLearnerAttempt: false }));
    expect(r.usable).toBe(false);
    expect(r.expectedEffectSize).toBe(0);
  });

  it('claims no effect when the problem admits only one approach', () => {
    const r = assessFidelity(design({ affordsMultipleRepresentations: false }));
    expect(r.usable).toBe(false);
  });

  it('names every missing element', () => {
    const r = assessFidelity(design({ capturesAttempts: false, framesFailureAsExpected: false }));
    expect(r.missingElements).toHaveLength(2);
    expect(r.expectedEffectSize).toBeLessThan(0.58);
  });
});

describe('calibration', () => {
  const obs = (
    confidence: number,
    isCorrect: boolean,
    conceptId = 'c1',
  ): CalibrationObservation => ({
    confidence,
    isCorrect,
    conceptId,
  });

  it('withholds judgement below the minimum sample', () => {
    const r = assessCalibration([obs(5, true), obs(4, false)]);
    expect(r.band).toBe('insufficient_data');
  });

  it('detects overconfidence', () => {
    const observations = Array.from({ length: 40 }, (_, i) => obs(5, i % 4 === 0));
    const r = assessCalibration(observations);
    expect(r.band).toBe('overconfident');
    expect(r.bias).toBeGreaterThan(0);
    expect(r.feedback).toContain('stop studying');
  });

  it('detects underconfidence', () => {
    const observations = Array.from({ length: 40 }, (_, i) => obs(1, i % 5 !== 0));
    const r = assessCalibration(observations);
    expect(r.band).toBe('underconfident');
    expect(r.feedback).toContain('know more than you think');
  });

  it('recognises good calibration', () => {
    // Confidence 4 (0.75) with ~75% accuracy.
    const observations = Array.from({ length: 60 }, (_, i) => obs(4, i % 4 !== 0));
    expect(assessCalibration(observations).band).toBe('well_calibrated');
  });

  it('surfaces per-concept blind spots', () => {
    const observations = [
      ...Array.from({ length: 30 }, (_, i) => obs(4, i % 4 !== 0, 'safe')),
      ...Array.from({ length: 20 }, () => obs(5, false, 'blindspot')),
    ];
    const r = assessCalibration(observations);
    expect(r.blindSpots[0]!.conceptId).toBe('blindspot');
  });

  it('samples confidence requests rather than asking every time', () => {
    let asked = 0;
    for (let i = 0; i < 60; i++) {
      if (
        shouldRequestConfidence({
          itemsAnsweredThisSession: i,
          totalRatedObservations: 200,
          calibrationBand: 'well_calibrated',
        })
      ) {
        asked++;
      }
    }
    expect(asked).toBeGreaterThan(0);
    expect(asked).toBeLessThan(20);
  });

  it('asks more often of an overconfident learner, since the prompt itself helps', () => {
    const count = (band: 'overconfident' | 'well_calibrated') => {
      let n = 0;
      for (let i = 0; i < 60; i++) {
        if (
          shouldRequestConfidence({
            itemsAnsweredThisSession: i,
            totalRatedObservations: 200,
            calibrationBand: band,
          })
        ) {
          n++;
        }
      }
      return n;
    };
    expect(count('overconfident')).toBeGreaterThan(count('well_calibrated'));
  });
});

describe('pretesting', () => {
  const base = {
    mastery: undefined as MasteryState | undefined,
    prerequisiteReadiness: 0.6,
    isFirstEncounter: true,
    sessionItemsRemaining: 10,
  };

  it('pretests on a first encounter with adequate prerequisites', () => {
    const d = shouldPretest(base);
    expect(d.shouldPretest).toBe(true);
    expect(d.requiresImmediateFeedback).toBe(true);
  });

  it('ALWAYS requires immediate feedback', () => {
    // Pretesting without feedback is net-negative, so this flag is `true` in
    // the type, not merely at runtime.
    fc.assert(
      fc.property(
        fc.boolean(),
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.integer({ min: 0, max: 30 }),
        (first, readiness, remaining) => {
          const d = shouldPretest({
            ...base,
            isFirstEncounter: first,
            prerequisiteReadiness: readiness,
            sessionItemsRemaining: remaining,
          });
          expect(d.requiresImmediateFeedback).toBe(true);
        },
      ),
    );
  });

  it('does not pretest material already encountered', () => {
    expect(shouldPretest({ ...base, isFirstEncounter: false }).shouldPretest).toBe(false);
  });

  it('does not pretest with no prior knowledge to activate', () => {
    expect(shouldPretest({ ...base, prerequisiteReadiness: 0.1 }).shouldPretest).toBe(false);
  });

  it('does not pretest when there is no room for the feedback', () => {
    expect(shouldPretest({ ...base, sessionItemsRemaining: 1 }).shouldPretest).toBe(false);
  });
});

describe('elaboration prompts', () => {
  const base = {
    mastery: 0.5,
    justAnsweredCorrectly: true,
    confusableConceptId: null as string | null,
    itemsSinceLastPrompt: 10,
    conceptName: 'quadratic equations',
  };

  it('does not interrupt too often', () => {
    expect(selectElaborationPrompt({ ...base, itemsSinceLastPrompt: 2 })).toBeNull();
  });

  it('does not compete with corrective feedback after a wrong answer', () => {
    expect(selectElaborationPrompt({ ...base, justAnsweredCorrectly: false })).toBeNull();
  });

  it('asks for boundary conditions near mastery', () => {
    expect(selectElaborationPrompt({ ...base, mastery: 0.85 })?.prompt).toBe(
      'when_would_this_fail',
    );
  });

  it('asks for discrimination when a confusable neighbour exists', () => {
    expect(
      selectElaborationPrompt({ ...base, mastery: 0.6, confusableConceptId: 'other' })?.prompt,
    ).toBe('how_does_this_differ');
  });

  it('asks for causal explanation while a schema is being built', () => {
    expect(selectElaborationPrompt({ ...base, mastery: 0.4 })?.prompt).toBe('why_does_this_work');
  });

  it('asks for connection to prior knowledge at the very start', () => {
    expect(selectElaborationPrompt({ ...base, mastery: 0.1 })?.prompt).toBe('connect_to_known');
  });
});
