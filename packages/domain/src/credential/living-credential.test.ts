import { describe, expect, it } from 'vitest';
import {
  assessEligibility,
  buildDecayModel,
  computeRetentionToday,
  CREDENTIAL_REQUIREMENTS,
  revalidationScope,
  type EvidenceSummary,
} from './living-credential.js';
import { emptyMasteryState, type MasteryState } from '../types.js';

const conceptStates = (
  n: number,
  mastery: number,
  se: number,
  stability: number,
): ReadonlyMap<string, MasteryState> => {
  const map = new Map<string, MasteryState>();
  for (let i = 0; i < n; i++) {
    const id = `c${i}`;
    map.set(id, {
      ...emptyMasteryState(id),
      mastery,
      masterySe: se,
      stability,
      lastReviewAt: new Date('2026-07-01T00:00:00Z'),
      evidenceCount: 40,
      verifiedCount: 20,
    });
  }
  return map;
};

const evidence = (over: Partial<EvidenceSummary> = {}): EvidenceSummary => {
  const masteryByConcept = over.masteryByConcept ?? conceptStates(10, 0.95, 0.04, 90);
  return {
    conceptScope: over.conceptScope ?? [...masteryByConcept.keys()],
    masteryByConcept,
    totalEvidenceItems: 600,
    totalSessions: 40,
    proctoredItems: 150,
    integrityIndex: 0.95,
    highestTier: 'proctored',
    evidenceSpanDays: 120,
    ...over,
  };
};

describe('assessEligibility', () => {
  it('rejects an empty scope', () => {
    const r = assessEligibility(evidence({ conceptScope: [], masteryByConcept: new Map() }));
    expect(r.eligible).toBe(false);
    expect(r.shortfalls[0]).toContain('empty');
  });

  it('awards diamond to overwhelming, durable, proctored evidence', () => {
    const r = assessEligibility(evidence());
    expect(r.eligible).toBe(true);
    expect(r.level).toBe('diamond');
  });

  it('refuses gold without proctored evidence, however strong the practice record', () => {
    const r = assessEligibility(evidence({ proctoredItems: 0, highestTier: 'verified' }));
    expect(r.level).not.toBe('gold');
    expect(r.level).not.toBe('diamond');
  });

  it('refuses a credential when the estimate is too uncertain, even at high mastery', () => {
    // This is the crux: high mastery with wide error bars is not a claim we sign.
    const r = assessEligibility(evidence({ masteryByConcept: conceptStates(10, 0.97, 0.45, 90) }));
    expect(r.eligible).toBe(false);
    expect(r.shortfalls.some((s) => s.includes('uncertainty'))).toBe(true);
  });

  it('does not let strength in some concepts paper over gaps in others', () => {
    const mixed = new Map<string, MasteryState>();
    for (let i = 0; i < 10; i++) {
      const id = `c${i}`;
      // Half excellent, half unknown. The mean looks passable; coverage does not.
      mixed.set(id, {
        ...emptyMasteryState(id),
        mastery: i < 5 ? 1.0 : 0.4,
        masterySe: 0.04,
        stability: 90,
        lastReviewAt: new Date('2026-07-01T00:00:00Z'),
        evidenceCount: 40,
      });
    }
    const r = assessEligibility(evidence({ masteryByConcept: mixed }));
    expect(r.conceptCoverage).toBeCloseTo(0.5, 3);
    expect(r.level).toBeNull();
    expect(r.shortfalls.some((s) => s.includes('concepts meet the bar'))).toBe(true);
  });

  it('refuses diamond when evidence was gathered over too short a span', () => {
    const r = assessEligibility(evidence({ evidenceSpanDays: 10 }));
    expect(r.level).toBe('gold');
  });

  it('explains every shortfall rather than returning a bare refusal', () => {
    const r = assessEligibility(
      evidence({
        masteryByConcept: conceptStates(10, 0.3, 0.4, 5),
        totalEvidenceItems: 5,
        totalSessions: 1,
        proctoredItems: 0,
        integrityIndex: 0.4,
        highestTier: 'practice',
      }),
    );
    expect(r.eligible).toBe(false);
    expect(r.shortfalls.length).toBeGreaterThan(2);
    for (const s of r.shortfalls) expect(s.length).toBeGreaterThan(10);
  });

  it('keeps the level ladder strictly ordered in strictness', () => {
    const levels = ['bronze', 'silver', 'gold', 'diamond'] as const;
    for (let i = 1; i < levels.length; i++) {
      const lower = CREDENTIAL_REQUIREMENTS[levels[i - 1]!];
      const higher = CREDENTIAL_REQUIREMENTS[levels[i]!];
      expect(higher.minMastery).toBeGreaterThanOrEqual(lower.minMastery);
      expect(higher.maxMasterySe).toBeLessThanOrEqual(lower.maxMasterySe);
      expect(higher.minEvidenceItems).toBeGreaterThanOrEqual(lower.minEvidenceItems);
      expect(higher.minProctoredItems).toBeGreaterThanOrEqual(lower.minProctoredItems);
    }
  });
});

describe('living credential decay', () => {
  const issuedAt = new Date('2026-01-01T00:00:00Z');

  it('reports near-full retention immediately after issue', () => {
    const model = buildDecayModel(evidence(), issuedAt);
    const snap = computeRetentionToday(model, issuedAt);
    expect(snap.retentionToday).toBeGreaterThan(0.9);
    expect(snap.recommendation).toBe('current');
  });

  it('decays over time — the property no other credential has', () => {
    const model = buildDecayModel(
      evidence({ masteryByConcept: conceptStates(10, 0.95, 0.04, 30) }),
      issuedAt,
    );
    const after30 = computeRetentionToday(model, new Date('2026-01-31T00:00:00Z'));
    const after365 = computeRetentionToday(model, new Date('2027-01-01T00:00:00Z'));

    expect(after365.retentionToday).toBeLessThan(after30.retentionToday);
    expect(after365.recommendation).toBe('revalidation_required');
  });

  it('decays more slowly for knowledge consolidated over a longer period', () => {
    const fragile = buildDecayModel(
      evidence({ masteryByConcept: conceptStates(5, 0.95, 0.04, 10) }),
      issuedAt,
    );
    const durable = buildDecayModel(
      evidence({ masteryByConcept: conceptStates(5, 0.95, 0.04, 400) }),
      issuedAt,
    );
    const at = new Date('2026-07-01T00:00:00Z');
    expect(computeRetentionToday(durable, at).retentionToday).toBeGreaterThan(
      computeRetentionToday(fragile, at).retentionToday,
    );
  });

  it('restarts the clock from the last revalidation', () => {
    const model = buildDecayModel(
      evidence({ masteryByConcept: conceptStates(5, 0.95, 0.04, 30) }),
      issuedAt,
    );
    const now = new Date('2027-01-01T00:00:00Z');
    const stale = computeRetentionToday(model, now);
    const refreshed = computeRetentionToday(model, now, new Date('2026-12-20T00:00:00Z'));
    expect(refreshed.retentionToday).toBeGreaterThan(stale.retentionToday);
  });

  it('never claims more retention than was demonstrated at issue', () => {
    const model = buildDecayModel(
      evidence({ masteryByConcept: conceptStates(5, 0.7, 0.05, 1000) }),
      issuedAt,
    );
    const snap = computeRetentionToday(model, issuedAt);
    expect(snap.retentionToday).toBeLessThanOrEqual(0.7 + 1e-9);
  });

  it('narrates without overclaiming once retention is low', () => {
    const model = buildDecayModel(
      evidence({ masteryByConcept: conceptStates(5, 0.9, 0.04, 5) }),
      issuedAt,
    );
    const snap = computeRetentionToday(model, new Date('2027-06-01T00:00:00Z'));
    expect(snap.narrative).toContain('should not be read as');
  });

  it('surfaces the weakest concepts first', () => {
    const map = new Map<string, MasteryState>([
      [
        'strong',
        { ...emptyMasteryState('strong'), mastery: 0.9, stability: 500, evidenceCount: 20 },
      ],
      ['weak', { ...emptyMasteryState('weak'), mastery: 0.9, stability: 3, evidenceCount: 20 }],
    ]);
    const model = buildDecayModel(evidence({ masteryByConcept: map }), issuedAt);
    const snap = computeRetentionToday(model, new Date('2026-06-01T00:00:00Z'));
    expect(snap.weakestConcepts[0]!.conceptId).toBe('weak');
  });
});

describe('revalidationScope', () => {
  it('targets only the concepts that actually decayed', () => {
    const map = new Map<string, MasteryState>([
      [
        'durable',
        { ...emptyMasteryState('durable'), mastery: 0.9, stability: 2000, evidenceCount: 20 },
      ],
      [
        'fragile',
        { ...emptyMasteryState('fragile'), mastery: 0.9, stability: 2, evidenceCount: 20 },
      ],
    ]);
    const issuedAt = new Date('2026-01-01T00:00:00Z');
    const model = buildDecayModel(evidence({ masteryByConcept: map }), issuedAt);
    const snap = computeRetentionToday(model, new Date('2026-08-01T00:00:00Z'));

    const scope = revalidationScope(snap, model);
    expect(scope).toContain('fragile');
    expect(scope).not.toContain('durable');
  });
});
