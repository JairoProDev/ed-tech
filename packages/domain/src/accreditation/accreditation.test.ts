import { describe, expect, it } from 'vitest';
import {
  computeDeliverability,
  validateClassification,
  type CreditUnit,
  type LearningOutcome,
} from './delivery-mode.js';
import { computeDegreeProgress, type ProgressInput } from './progress.js';
import { emptyMasteryState, type MasteryState } from '../types.js';

const outcome = (over: Partial<LearningOutcome> = {}): LearningOutcome => ({
  code: 'O1',
  statement: 'Explain the pharmacokinetics of beta-adrenergic antagonists',
  deliveryMode: 'remote_async',
  assessment: 'proctored_required',
  rationale: 'Purely propositional knowledge, assessable by written examination at distance.',
  conceptSlugs: ['pharmacokinetics'],
  notionalHours: 10,
  ...over,
});

const unit = (over: Partial<CreditUnit> = {}): CreditUnit => ({
  code: 'U1',
  title: 'Pharmacology I',
  credits: 6,
  outcomes: [outcome()],
  prerequisiteUnits: [],
  year: 2,
  ...over,
});

describe('computeDeliverability', () => {
  it('reports a fully remote qualification as 100% deliverable', () => {
    const r = computeDeliverability([unit()]);
    expect(r.remoteDeliverableFraction).toBe(1);
    expect(r.fullyRemoteCredits).toBe(6);
    expect(r.inPersonCredits).toBe(0);
  });

  it('reports a purely clinical unit as 0% deliverable', () => {
    const clinical = unit({
      outcomes: [
        outcome({
          code: 'O2',
          statement: 'Perform a cardiovascular examination on a patient',
          deliveryMode: 'in_person_clinical',
          assessment: 'supervisor_attestation',
          rationale: 'Requires direct supervised contact with real patients; no remote substitute.',
        }),
      ],
    });
    const r = computeDeliverability([clinical]);
    expect(r.remoteDeliverableFraction).toBe(0);
    expect(r.inPersonCredits).toBe(6);
  });

  it('weights hybrid units by notional hours, not by credit count', () => {
    const hybrid = unit({
      credits: 10,
      outcomes: [
        outcome({ code: 'A', notionalHours: 80 }),
        outcome({
          code: 'B',
          statement: 'Carry out gross anatomical dissection of the thorax',
          deliveryMode: 'in_person_facility',
          assessment: 'in_person_practical',
          rationale: 'Requires a cadaveric dissection facility; not simulable to standard.',
          notionalHours: 20,
        }),
      ],
    });
    const r = computeDeliverability([hybrid]);
    expect(r.remoteDeliverableFraction).toBeCloseTo(0.8, 4);
    expect(r.partiallyRemoteCredits).toBeCloseTo(8, 4);
    expect(r.unitBreakdown[0]!.classification).toBe('hybrid');
  });

  it('ranks blocking outcomes by the hours they consume', () => {
    const u = unit({
      outcomes: [
        outcome({ code: 'A', notionalHours: 10 }),
        outcome({
          code: 'BIG',
          statement: 'Complete a supervised clinical placement in internal medicine',
          deliveryMode: 'in_person_clinical',
          assessment: 'supervisor_attestation',
          rationale: 'Clinical placement requires patient contact under registered supervision.',
          notionalHours: 200,
        }),
        outcome({
          code: 'SMALL',
          statement: 'Operate a light microscope to identify tissue types',
          deliveryMode: 'in_person_facility',
          assessment: 'in_person_practical',
          rationale: 'Requires laboratory microscopy equipment on site.',
          notionalHours: 15,
        }),
      ],
    });
    const r = computeDeliverability([u]);
    expect(r.blockingOutcomes[0]!.outcomeCode).toBe('BIG');
  });

  it('handles an empty qualification without dividing by zero', () => {
    const r = computeDeliverability([]);
    expect(r.remoteDeliverableFraction).toBe(0);
    expect(r.totalCredits).toBe(0);
  });

  it('rejects negative credits', () => {
    expect(() => computeDeliverability([unit({ credits: -1 })])).toThrow(RangeError);
  });
});

describe('validateClassification', () => {
  it('accepts a well-formed qualification', () => {
    expect(validateClassification([unit()])).toEqual([]);
  });

  it('catches a physical procedure smuggled into a remote classification', () => {
    // The failure mode that would destroy our credibility if it ever shipped.
    const bad = unit({
      outcomes: [
        outcome({
          code: 'X',
          statement: 'Suture a surgical wound using an interrupted technique',
          deliveryMode: 'remote_async',
        }),
      ],
    });
    const problems = validateClassification([bad]);
    expect(problems.some((p) => p.includes('suture'))).toBe(true);
  });

  it('demands a substantive rationale for every classification', () => {
    const problems = validateClassification([
      unit({ outcomes: [outcome({ rationale: 'because' })] }),
    ]);
    expect(problems.some((p) => p.includes('rationale'))).toBe(true);
  });

  it('rejects a remote outcome that maps to no concepts', () => {
    const problems = validateClassification([unit({ outcomes: [outcome({ conceptSlugs: [] })] })]);
    expect(problems.some((p) => p.includes('no concepts'))).toBe(true);
  });

  it('rejects clinical outcomes assessed without direct observation', () => {
    const problems = validateClassification([
      unit({
        outcomes: [
          outcome({
            statement: 'Manage an acute presentation in the emergency department',
            deliveryMode: 'in_person_clinical',
            assessment: 'practice_sufficient',
            rationale: 'Requires supervised patient contact in an acute clinical setting.',
          }),
        ],
      }),
    ]);
    expect(problems.some((p) => p.includes('direct observation'))).toBe(true);
  });

  it('catches duplicate codes and dangling prerequisites', () => {
    const problems = validateClassification([
      unit({ code: 'U1' }),
      unit({ code: 'U1' }),
      unit({ code: 'U2', prerequisiteUnits: ['GHOST'] }),
    ]);
    expect(problems.some((p) => p.includes('duplicate unit code'))).toBe(true);
    expect(problems.some((p) => p.includes('GHOST'))).toBe(true);
  });

  it('rejects a unit declaring no outcomes', () => {
    expect(validateClassification([unit({ outcomes: [] })])).toContainEqual(
      expect.stringContaining('no learning outcomes'),
    );
  });
});

describe('computeDegreeProgress', () => {
  const mastered = (slug: string, mastery: number, se = 0.04): [string, MasteryState] => [
    slug,
    { ...emptyMasteryState(slug), mastery, masterySe: se, evidenceCount: 60 },
  ];

  const progressInput = (over: Partial<ProgressInput> = {}): ProgressInput => ({
    programCode: 'MED',
    units: [unit()],
    conceptIdBySlug: new Map([['pharmacokinetics', 'pharmacokinetics']]),
    mastery: new Map(),
    awardedUnitCodes: new Set(),
    proctoredItemsByUnit: new Map(),
    ...over,
  });

  it('reports nothing started with no evidence', () => {
    const r = computeDegreeProgress(progressInput());
    expect(r.creditsAwarded).toBe(0);
    expect(r.units[0]!.status).toBe('not_started');
  });

  it('holds credit pending a proctored assessment even when mastery is complete', () => {
    const r = computeDegreeProgress(
      progressInput({ mastery: new Map([mastered('pharmacokinetics', 0.95)]) }),
    );
    expect(r.units[0]!.status).toBe('evidence_complete');
    expect(r.creditsAwarded).toBe(0);
  });

  it('awards credit once proctored evidence exists', () => {
    const r = computeDegreeProgress(
      progressInput({
        mastery: new Map([mastered('pharmacokinetics', 0.95)]),
        proctoredItemsByUnit: new Map([['U1', 60]]),
      }),
    );
    expect(r.units[0]!.status).toBe('awarded');
    expect(r.creditsAwarded).toBe(6);
    expect(r.completionFraction).toBe(1);
  });

  it('withholds credit when mastery is high but uncertain', () => {
    const r = computeDegreeProgress(
      progressInput({
        mastery: new Map([mastered('pharmacokinetics', 0.99, 0.4)]),
        proctoredItemsByUnit: new Map([['U1', 60]]),
      }),
    );
    expect(r.units[0]!.status).not.toBe('awarded');
    expect(r.units[0]!.outcomes[0]!.blockedReason).toContain('uncertain');
  });

  it('takes the minimum across concepts, so one gap blocks the outcome', () => {
    const multi = unit({
      outcomes: [outcome({ conceptSlugs: ['a', 'b'] })],
    });
    const r = computeDegreeProgress(
      progressInput({
        units: [multi],
        conceptIdBySlug: new Map([
          ['a', 'a'],
          ['b', 'b'],
        ]),
        mastery: new Map([mastered('a', 0.99), mastered('b', 0.3)]),
        proctoredItemsByUnit: new Map([['U1', 60]]),
      }),
    );
    expect(r.units[0]!.outcomes[0]!.met).toBe(false);
  });

  it('caps platform-earnable credit at the remotely deliverable fraction', () => {
    const hybrid = unit({
      credits: 10,
      outcomes: [
        outcome({ code: 'A', notionalHours: 70, assessment: 'practice_sufficient' }),
        outcome({
          code: 'B',
          statement: 'Complete a supervised placement in general practice',
          deliveryMode: 'in_person_clinical',
          assessment: 'supervisor_attestation',
          rationale: 'Requires patient contact under registered clinical supervision.',
          notionalHours: 30,
          conceptSlugs: [],
        }),
      ],
    });
    const r = computeDegreeProgress(
      progressInput({
        units: [hybrid],
        mastery: new Map([mastered('pharmacokinetics', 0.95)]),
      }),
    );
    expect(r.platformEarnableCredits).toBeCloseTo(7, 2);
    expect(r.units[0]!.outcomes[1]!.blockedReason).toContain('supervised clinical placement');
  });

  it('marks a wholly in-person unit as requiring attendance, never as blocked', () => {
    const clinical = unit({
      outcomes: [
        outcome({
          statement: 'Complete a supervised surgical rotation',
          deliveryMode: 'in_person_clinical',
          assessment: 'supervisor_attestation',
          rationale: 'Requires theatre attendance under registered surgical supervision.',
          conceptSlugs: [],
        }),
      ],
    });
    const r = computeDegreeProgress(progressInput({ units: [clinical] }));
    expect(r.units[0]!.status).toBe('requires_in_person');
    expect(r.platformEarnableCredits).toBe(0);
  });

  it('resolves prerequisites in dependency order, not declaration order', () => {
    // U2 depends on U1 but is declared first. A naive pass would report U2 blocked.
    const u1 = unit({ code: 'U1', credits: 3, outcomes: [outcome({ code: 'A1' })] });
    const u2 = unit({
      code: 'U2',
      credits: 3,
      prerequisiteUnits: ['U1'],
      outcomes: [outcome({ code: 'A2' })],
    });

    const r = computeDegreeProgress(
      progressInput({
        units: [u2, u1],
        mastery: new Map([mastered('pharmacokinetics', 0.95)]),
        proctoredItemsByUnit: new Map([
          ['U1', 60],
          ['U2', 60],
        ]),
      }),
    );
    const byCode = new Map(r.units.map((u) => [u.code, u]));
    expect(byCode.get('U1')!.status).toBe('awarded');
    expect(byCode.get('U2')!.status).toBe('awarded');
    expect(r.creditsAwarded).toBe(6);
  });

  it('does not hang on a prerequisite cycle', () => {
    const a = unit({ code: 'A', prerequisiteUnits: ['B'] });
    const b = unit({ code: 'B', prerequisiteUnits: ['A'] });
    const r = computeDegreeProgress(progressInput({ units: [a, b] }));
    expect(r.units).toHaveLength(2);
  });

  it('narrates the platform ceiling honestly', () => {
    const r = computeDegreeProgress(progressInput());
    expect(r.narrative).toContain('deliverable and assessable on this platform');
    expect(r.narrative).toContain('partner institution');
  });
});
