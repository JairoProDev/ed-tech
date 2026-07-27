import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  assessFlow,
  assessNeeds,
  GRACE_ACCRUAL_DAYS,
  MAX_GRACE_DAYS,
  selectIntervention,
  STREAK_DEEMPHASIS_THRESHOLD,
  STREAK_MIN_ITEMS,
  updateStreak,
  type NeedSignals,
  type StreakState,
} from './self-determination.js';

const signals = (over: Partial<NeedSignals> = {}): NeedSignals => ({
  choicesMade: 5,
  choicesOffered: 10,
  selfInitiatedSessions: 5,
  totalSessions: 10,
  recentAccuracy: 0.7,
  conceptsMasteredRecently: 2,
  consecutiveFailures: 0,
  contributionsMade: 1,
  helpfulVotesReceived: 2,
  peerInteractions: 2,
  hasCohort: false,
  ...over,
});

describe('need assessment', () => {
  it('keeps every need score within [0,1]', () => {
    fc.assert(
      fc.property(
        fc.record({
          choicesMade: fc.integer({ min: 0, max: 100 }),
          choicesOffered: fc.integer({ min: 0, max: 100 }),
          selfInitiatedSessions: fc.integer({ min: 0, max: 100 }),
          totalSessions: fc.integer({ min: 0, max: 100 }),
          recentAccuracy: fc.double({ min: 0, max: 1, noNaN: true }),
          conceptsMasteredRecently: fc.integer({ min: 0, max: 50 }),
          consecutiveFailures: fc.integer({ min: 0, max: 20 }),
          contributionsMade: fc.integer({ min: 0, max: 100 }),
          helpfulVotesReceived: fc.integer({ min: 0, max: 200 }),
          peerInteractions: fc.integer({ min: 0, max: 100 }),
          hasCohort: fc.boolean(),
        }),
        (s) => {
          const n = assessNeeds(s);
          for (const v of [n.autonomy, n.competence, n.relatedness]) {
            expect(v).toBeGreaterThanOrEqual(0);
            expect(v).toBeLessThanOrEqual(1);
          }
        },
      ),
    );
  });

  it('reads competence from real performance and never inflates it', () => {
    const failing = assessNeeds(signals({ recentAccuracy: 0.2, conceptsMasteredRecently: 0 }));
    const succeeding = assessNeeds(signals({ recentAccuracy: 0.9, conceptsMasteredRecently: 5 }));
    expect(failing.competence).toBeLessThan(succeeding.competence);
    expect(failing.competence).toBeLessThan(0.4);
  });

  it('identifies the weakest need', () => {
    const lonely = assessNeeds(
      signals({
        contributionsMade: 0,
        helpfulVotesReceived: 0,
        peerInteractions: 0,
        hasCohort: false,
      }),
    );
    expect(lonely.weakest).toBe('relatedness');
  });
});

describe('interventions', () => {
  it('NEVER uses an extrinsic reward', () => {
    // The overjustification effect: rewarding intrinsically motivated behaviour
    // reduces the motivation it was meant to build.
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.integer({ min: 0, max: 10 }),
        (autonomy, competence, relatedness, failures) => {
          const needs = {
            autonomy,
            competence,
            relatedness,
            weakest:
              autonomy <= competence && autonomy <= relatedness
                ? ('autonomy' as const)
                : competence <= relatedness
                  ? ('competence' as const)
                  : ('relatedness' as const),
          };
          const intervention = selectIntervention(
            needs,
            signals({ consecutiveFailures: failures }),
          );
          expect(intervention.usesExtrinsicReward).toBe(false);
        },
      ),
    );
  });

  it('fixes a competence deficit by changing reality, not by praising', () => {
    const needs = assessNeeds(signals({ recentAccuracy: 0.15, consecutiveFailures: 4 }));
    const intervention = selectIntervention(needs, signals({ consecutiveFailures: 4 }));
    expect(intervention.kind).toBe('adjust_difficulty');
    expect(intervention.message).toContain('our side');
  });

  it('offers real choice when autonomy is the deficit', () => {
    const needs = {
      autonomy: 0.1,
      competence: 0.8,
      relatedness: 0.8,
      weakest: 'autonomy' as const,
    };
    expect(selectIntervention(needs, signals()).kind).toBe('offer_choice');
  });

  it('invites contribution when relatedness is the deficit', () => {
    const needs = {
      autonomy: 0.8,
      competence: 0.8,
      relatedness: 0.1,
      weakest: 'relatedness' as const,
    };
    const intervention = selectIntervention(needs, signals({ contributionsMade: 0 }));
    expect(intervention.kind).toBe('invite_contribution');
  });
});

describe('streaks — avoiding the documented dark pattern', () => {
  const state = (over: Partial<StreakState> = {}): StreakState => ({
    currentDays: 5,
    bestDays: 10,
    graceDaysAvailable: 0,
    lastQualifyingDate: '2026-07-20',
    ...over,
  });

  const session = (over = {}) => ({
    itemsAnswered: 10,
    evidenceWeight: 8,
    date: '2026-07-21',
    ...over,
  });

  it('refuses to count a trivial session, closing the exploit', () => {
    // The documented failure mode is users doing the easiest possible lesson to
    // keep the number alive. Here the cheapest qualifying path is a real session.
    const r = updateStreak(state(), session({ itemsAnswered: 1, evidenceWeight: 0.5 }));
    expect(r.qualified).toBe(false);
    expect(r.currentDays).toBe(5);
    expect(r.message).toContain('honest streak');
  });

  it('extends on a qualifying consecutive day', () => {
    const r = updateStreak(state(), session());
    expect(r.currentDays).toBe(6);
    expect(r.qualified).toBe(true);
  });

  it('does not double-count the same day', () => {
    const r = updateStreak(state({ lastQualifyingDate: '2026-07-21' }), session());
    expect(r.currentDays).toBe(5);
  });

  it('accrues grace days automatically and never sells them', () => {
    const r = updateStreak(
      state({ currentDays: GRACE_ACCRUAL_DAYS - 1, graceDaysAvailable: 0 }),
      session(),
    );
    expect(r.graceDaysAvailable).toBe(1);
    expect(r.message).toContain('grace day');
  });

  it('caps grace days', () => {
    let s = state({ currentDays: 0, graceDaysAvailable: MAX_GRACE_DAYS });
    for (let day = 1; day <= GRACE_ACCRUAL_DAYS * 3; day++) {
      const date = new Date(Date.UTC(2026, 6, day)).toISOString().slice(0, 10);
      const prev = new Date(Date.UTC(2026, 6, day - 1)).toISOString().slice(0, 10);
      s = updateStreak({ ...s, lastQualifyingDate: prev }, session({ date }));
    }
    expect(s.graceDaysAvailable).toBeLessThanOrEqual(MAX_GRACE_DAYS);
  });

  it('spends grace to cover a missed day', () => {
    const r = updateStreak(
      state({ currentDays: 10, graceDaysAvailable: 2, lastQualifyingDate: '2026-07-19' }),
      session({ date: '2026-07-21' }),
    );
    expect(r.graceUsed).toBe(true);
    expect(r.currentDays).toBe(11);
    expect(r.graceDaysAvailable).toBe(1);
    expect(r.message).toContain('not have to buy them');
  });

  it('resets when the gap exceeds available grace, and says something kind', () => {
    // This message is read at the exact moment someone decides whether to quit.
    const r = updateStreak(
      state({ currentDays: 40, graceDaysAvailable: 0, lastQualifyingDate: '2026-07-01' }),
      session({ date: '2026-07-21' }),
    );
    expect(r.currentDays).toBe(1);
    expect(r.bestDays).toBe(10);
    expect(r.message).toContain('came back anyway');
    expect(r.message).toContain('Nothing you learned was lost');
  });

  it('de-emphasises the counter once the habit is established', () => {
    const r = updateStreak(state({ currentDays: STREAK_DEEMPHASIS_THRESHOLD + 5 }), session());
    expect(r.displayProminently).toBe(false);
  });

  it('never lets the current streak exceed the best', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 500 }),
        fc.integer({ min: 0, max: 500 }),
        (current, best) => {
          const r = updateStreak(
            state({ currentDays: current, bestDays: Math.max(current, best) }),
            session(),
          );
          expect(r.currentDays).toBeLessThanOrEqual(r.bestDays);
        },
      ),
    );
  });

  it('requires the declared minimum items', () => {
    const justUnder = updateStreak(
      state(),
      session({ itemsAnswered: STREAK_MIN_ITEMS - 1, evidenceWeight: 10 }),
    );
    expect(justUnder.qualified).toBe(false);
  });
});

describe('flow', () => {
  const base = {
    recentAccuracy: 0.78,
    meanTimeRatio: 1.0,
    consecutiveFailures: 0,
    consecutiveSuccesses: 2,
    disengagementSignals: 0,
  };

  it('recognises flow and changes nothing', () => {
    const r = assessFlow(base);
    expect(r.state).toBe('flow');
    expect(r.difficultyAdjustment).toBe(0);
  });

  it('detects anxiety and eases off', () => {
    const r = assessFlow({ ...base, consecutiveFailures: 4, recentAccuracy: 0.3 });
    expect(r.state).toBe('anxiety');
    expect(r.difficultyAdjustment).toBeLessThan(0);
  });

  it('detects boredom and raises difficulty', () => {
    // The opposite correction to anxiety — serving a bored learner easier
    // material makes disengagement faster.
    const r = assessFlow({
      ...base,
      consecutiveSuccesses: 10,
      recentAccuracy: 0.97,
      meanTimeRatio: 0.4,
    });
    expect(r.state).toBe('boredom');
    expect(r.difficultyAdjustment).toBeGreaterThan(0);
  });

  it('distinguishes apathy, where difficulty is not the problem', () => {
    const r = assessFlow({ ...base, disengagementSignals: 4, recentAccuracy: 0.7 });
    expect(r.state).toBe('apathy');
    expect(r.difficultyAdjustment).toBe(0);
    expect(r.rationale).toContain('not a difficulty problem');
  });

  it('bounds the adjustment', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: 0, max: 4, noNaN: true }),
        fc.integer({ min: 0, max: 20 }),
        fc.integer({ min: 0, max: 20 }),
        fc.integer({ min: 0, max: 10 }),
        (acc, ratio, fails, wins, dis) => {
          const r = assessFlow({
            recentAccuracy: acc,
            meanTimeRatio: ratio,
            consecutiveFailures: fails,
            consecutiveSuccesses: wins,
            disengagementSignals: dis,
          });
          expect(Math.abs(r.difficultyAdjustment)).toBeLessThanOrEqual(1);
        },
      ),
    );
  });
});
