/**
 * The living credential.
 *
 * Every credential in existence — every diploma, every certificate, every badge —
 * reports a measurement taken on one day and then asserts it forever. A medical
 * degree awarded in 2011 says exactly as much today as it did the afternoon it
 * was printed, which is to say: that someone passed something, once, fourteen
 * years ago.
 *
 * We issue credentials that report two numbers instead of one:
 *
 *     mastery at issue     what was demonstrated, and when, and under what
 *                          conditions, and with how much evidence
 *     retention today      the probability, computed now, that the holder can
 *                          still produce it
 *
 * This is not a gimmick. It is the only defensible position once you accept the
 * forgetting curve is real, and it turns a credential from a static claim into a
 * live signal — which is what makes it valuable to an employer and worth
 * re-validating to a holder.
 *
 * The design constraint that follows: we must be MORE conservative about issuing
 * than any existing awarding body, because a credential that decays is only
 * trustworthy if the initial measurement was sound.
 */

import { clamp } from '../math/stats.js';
import { retrievability } from '../memory/fsrs.js';
import { TIER_RANK, type IntegrityTier, type MasteryState, type UUID } from '../types.js';

export type CredentialLevel = 'bronze' | 'silver' | 'gold' | 'diamond';

export interface CredentialRequirement {
  readonly level: CredentialLevel;
  readonly minMastery: number;
  /** Maximum acceptable uncertainty. Wide error bars mean we have not measured enough. */
  readonly maxMasterySe: number;
  readonly minEvidenceItems: number;
  readonly minSessions: number;
  readonly minProctoredItems: number;
  readonly minIntegrityIndex: number;
  /** Fraction of in-scope concepts that must individually clear minMastery. */
  readonly minConceptCoverage: number;
}

/**
 * The ladder.
 *
 * Bronze is achievable from unsupervised practice and is honest about being a
 * self-assessment. Gold and above require proctored evidence, because beyond a
 * certain point a claim about a person must be backed by an observation of that
 * person. Diamond additionally requires evidence gathered over time, which is the
 * only way to distinguish durable knowledge from a good week.
 */
export const CREDENTIAL_REQUIREMENTS: Readonly<Record<CredentialLevel, CredentialRequirement>> =
  Object.freeze({
    bronze: {
      level: 'bronze',
      minMastery: 0.7,
      maxMasterySe: 0.18,
      minEvidenceItems: 40,
      minSessions: 4,
      minProctoredItems: 0,
      minIntegrityIndex: 0.7,
      minConceptCoverage: 0.6,
    },
    silver: {
      level: 'silver',
      minMastery: 0.8,
      maxMasterySe: 0.12,
      minEvidenceItems: 120,
      minSessions: 10,
      minProctoredItems: 0,
      minIntegrityIndex: 0.8,
      minConceptCoverage: 0.75,
    },
    gold: {
      level: 'gold',
      minMastery: 0.87,
      maxMasterySe: 0.08,
      minEvidenceItems: 250,
      minSessions: 18,
      minProctoredItems: 40,
      minIntegrityIndex: 0.88,
      minConceptCoverage: 0.85,
    },
    diamond: {
      level: 'diamond',
      minMastery: 0.93,
      maxMasterySe: 0.05,
      minEvidenceItems: 500,
      minSessions: 30,
      minProctoredItems: 120,
      minIntegrityIndex: 0.93,
      minConceptCoverage: 0.95,
    },
  });

export interface EvidenceSummary {
  readonly conceptScope: readonly UUID[];
  readonly masteryByConcept: ReadonlyMap<UUID, MasteryState>;
  readonly totalEvidenceItems: number;
  readonly totalSessions: number;
  readonly proctoredItems: number;
  /** Mean session integrity score across the evidence base, 0..1. */
  readonly integrityIndex: number;
  readonly highestTier: IntegrityTier;
  /** Span in days between first and last evidence. Diamond needs durability. */
  readonly evidenceSpanDays: number;
}

export interface EligibilityResult {
  readonly eligible: boolean;
  readonly level: CredentialLevel | null;
  /** Weighted mean mastery across the scope. */
  readonly aggregateMastery: number;
  /** Standard error of the MEAN mastery. Reported for display only. */
  readonly aggregateSe: number;
  /**
   * The largest per-concept standard error in scope. THIS is what gates
   * eligibility — see `worstConceptSe` in the module notes.
   */
  readonly worstConceptSe: number;
  readonly conceptCoverage: number;
  /** Why a higher level was not reached. Always populated — never a bare "no". */
  readonly shortfalls: readonly string[];
}

const LEVEL_ORDER: readonly CredentialLevel[] = ['diamond', 'gold', 'silver', 'bronze'];

/** Diamond additionally requires evidence spanning at least this many days. */
const DIAMOND_MIN_SPAN_DAYS = 60;

export function assessEligibility(evidence: EvidenceSummary): EligibilityResult {
  const scope = evidence.conceptScope;
  if (scope.length === 0) {
    return {
      eligible: false,
      level: null,
      aggregateMastery: 0,
      aggregateSe: 1,
      worstConceptSe: 1,
      conceptCoverage: 0,
      shortfalls: ['credential scope is empty'],
    };
  }

  let masterySum = 0;
  let varianceSum = 0;
  let worstConceptSe = 0;
  for (const conceptId of scope) {
    const state = evidence.masteryByConcept.get(conceptId);
    const se = state?.masterySe ?? 0.5;
    masterySum += state?.mastery ?? 0;
    varianceSum += se ** 2;
    if (se > worstConceptSe) worstConceptSe = se;
  }
  const aggregateMastery = masterySum / scope.length;
  // Standard error of the MEAN. Shrinks with scope size, which is correct for
  // the mean and wrong as an eligibility gate — see below.
  const aggregateSe = Math.sqrt(varianceSum) / scope.length;

  const shortfalls: string[] = [];

  for (const level of LEVEL_ORDER) {
    const req = CREDENTIAL_REQUIREMENTS[level];

    let covered = 0;
    for (const conceptId of scope) {
      const state = evidence.masteryByConcept.get(conceptId);
      if ((state?.mastery ?? 0) >= req.minMastery) covered++;
    }
    const coverage = covered / scope.length;

    const failures = collectFailures(evidence, req, aggregateMastery, worstConceptSe, coverage);

    if (failures.length === 0) {
      return {
        eligible: true,
        level,
        aggregateMastery: round3(aggregateMastery),
        aggregateSe: round3(aggregateSe),
        worstConceptSe: round3(worstConceptSe),
        conceptCoverage: round3(coverage),
        shortfalls: [],
      };
    }

    // Record the shortfalls for the LOWEST level we tried, so the learner is told
    // what stands between them and their first credential, not their fourth.
    if (level === 'bronze') shortfalls.push(...failures);
  }

  let bronzeCovered = 0;
  const bronzeReq = CREDENTIAL_REQUIREMENTS.bronze;
  for (const conceptId of scope) {
    const state = evidence.masteryByConcept.get(conceptId);
    if ((state?.mastery ?? 0) >= bronzeReq.minMastery) bronzeCovered++;
  }

  return {
    eligible: false,
    level: null,
    aggregateMastery: round3(aggregateMastery),
    aggregateSe: round3(aggregateSe),
    worstConceptSe: round3(worstConceptSe),
    conceptCoverage: round3(bronzeCovered / scope.length),
    shortfalls,
  };
}

/**
 * Note on which uncertainty gates eligibility.
 *
 * We gate on the WORST per-concept standard error, not on the standard error of
 * the mean. The distinction is not pedantic — it decides whether the credential
 * means anything.
 *
 * The SE of a mean shrinks as 1/sqrt(n). So a credential spanning 60 concepts,
 * each measured with a hopeless ±40% uncertainty, would show an aggregate SE
 * around ±5% and sail past every threshold. We would be issuing a confident
 * claim assembled entirely out of guesses, and the arithmetic would look
 * impeccable while doing it.
 *
 * A credential asserts competence in EACH concept in its scope, so it is only as
 * certain as its least-certain component. Same reasoning as taking the minimum
 * mastery across the concepts evidencing a single learning outcome.
 */
function collectFailures(
  evidence: EvidenceSummary,
  req: CredentialRequirement,
  aggregateMastery: number,
  worstConceptSe: number,
  coverage: number,
): readonly string[] {
  const f: string[] = [];

  if (aggregateMastery < req.minMastery) {
    f.push(
      `mastery ${(aggregateMastery * 100).toFixed(0)}% is below the ${(req.minMastery * 100).toFixed(0)}% required`,
    );
  }
  if (worstConceptSe > req.maxMasterySe) {
    f.push(
      `measurement uncertainty on the least-measured concept is ±${(worstConceptSe * 100).toFixed(0)}%, ` +
        `exceeding the ±${(req.maxMasterySe * 100).toFixed(0)}% ceiling — more evidence is needed, not more study`,
    );
  }
  if (evidence.totalEvidenceItems < req.minEvidenceItems) {
    f.push(`${evidence.totalEvidenceItems} of ${req.minEvidenceItems} evidence items`);
  }
  if (evidence.totalSessions < req.minSessions) {
    f.push(`${evidence.totalSessions} of ${req.minSessions} sessions`);
  }
  if (evidence.proctoredItems < req.minProctoredItems) {
    f.push(
      `${evidence.proctoredItems} of ${req.minProctoredItems} proctored items — this level ` +
        'requires supervised evidence',
    );
  }
  if (evidence.integrityIndex < req.minIntegrityIndex) {
    f.push(`integrity index ${evidence.integrityIndex.toFixed(2)} below ${req.minIntegrityIndex}`);
  }
  if (coverage < req.minConceptCoverage) {
    f.push(
      `${(coverage * 100).toFixed(0)}% of concepts meet the bar, ` +
        `${(req.minConceptCoverage * 100).toFixed(0)}% required — strength in some areas does ` +
        'not compensate for gaps in others',
    );
  }
  if (req.level === 'diamond' && evidence.evidenceSpanDays < DIAMOND_MIN_SPAN_DAYS) {
    f.push(
      `evidence spans ${Math.round(evidence.evidenceSpanDays)} days; diamond requires ` +
        `${DIAMOND_MIN_SPAN_DAYS} to distinguish durable knowledge from a strong few weeks`,
    );
  }
  if (req.minProctoredItems > 0 && TIER_RANK[evidence.highestTier] < TIER_RANK.proctored) {
    f.push('no proctored session on record');
  }

  return f;
}

/**
 * The decay model, frozen into the credential at issue time.
 *
 * Stored rather than recomputed from live state so that verification is a pure
 * function of the signed credential plus the current date. A verifier must be
 * able to check a credential without us — that is the entire point of a
 * verifiable credential — so everything needed must be inside it.
 */
export interface DecayModel {
  readonly issuedAt: string;
  /** Evidence-weighted mean stability across the scope, in days. */
  readonly meanStability: number;
  /** Per-concept stability, for a granular verification view. */
  readonly conceptStability: Readonly<Record<UUID, number>>;
  readonly masteryAtIssue: number;
}

export function buildDecayModel(evidence: EvidenceSummary, issuedAt: Date): DecayModel {
  const conceptStability: Record<UUID, number> = {};
  let stabilitySum = 0;
  let weightSum = 0;
  let masterySum = 0;

  for (const conceptId of evidence.conceptScope) {
    const state = evidence.masteryByConcept.get(conceptId);
    const stability = state?.stability ?? 0;
    const weight = Math.max(state?.evidenceCount ?? 0, 1);

    conceptStability[conceptId] = round3(stability);
    stabilitySum += stability * weight;
    weightSum += weight;
    masterySum += state?.mastery ?? 0;
  }

  return {
    issuedAt: issuedAt.toISOString(),
    meanStability: weightSum > 0 ? round3(stabilitySum / weightSum) : 0,
    conceptStability,
    masteryAtIssue: round3(masterySum / Math.max(evidence.conceptScope.length, 1)),
  };
}

export interface RetentionSnapshot {
  /** P(the holder can still produce this), computed now. */
  readonly retentionToday: number;
  readonly daysSinceIssue: number;
  /** Retention estimate per concept, weakest first. */
  readonly weakestConcepts: readonly { conceptId: UUID; retention: number }[];
  readonly recommendation: 'current' | 'refresh_soon' | 'revalidation_required';
  readonly narrative: string;
}

/**
 * Compute what the credential is worth today.
 *
 * Called on every public verification. Deterministic, cheap, and dependent only
 * on the signed decay model plus the clock.
 */
export function computeRetentionToday(
  model: DecayModel,
  now: Date,
  lastRevalidatedAt: Date | null = null,
): RetentionSnapshot {
  const reference = lastRevalidatedAt ?? new Date(model.issuedAt);
  const daysSince = Math.max(0, (now.getTime() - reference.getTime()) / 86_400_000);

  const perConcept: { conceptId: UUID; retention: number }[] = [];
  let sum = 0;
  let count = 0;

  for (const [conceptId, stability] of Object.entries(model.conceptStability)) {
    const r = retrievability(daysSince, stability);
    perConcept.push({ conceptId, retention: round3(r) });
    sum += r;
    count++;
  }

  const meanRetention =
    count > 0 ? sum / count : retrievability(daysSince, model.meanStability);

  // Retention of the knowledge, scaled by how well it was known at issue.
  const effective = clamp(meanRetention * model.masteryAtIssue, 0, 1);

  perConcept.sort((a, b) => a.retention - b.retention);

  const recommendation: RetentionSnapshot['recommendation'] =
    effective >= 0.8 ? 'current' : effective >= 0.6 ? 'refresh_soon' : 'revalidation_required';

  return {
    retentionToday: round3(effective),
    daysSinceIssue: Math.round(daysSince),
    weakestConcepts: perConcept.slice(0, 5),
    recommendation,
    narrative: narrate(effective, daysSince, recommendation),
  };
}

function narrate(
  retention: number,
  days: number,
  recommendation: RetentionSnapshot['recommendation'],
): string {
  const pct = (retention * 100).toFixed(0);
  const d = Math.round(days);

  switch (recommendation) {
    case 'current':
      return (
        `Measured ${d} days ago. Modelled retention today is ${pct}%. This credential ` +
        'reflects knowledge the holder is very likely to still be able to produce.'
      );
    case 'refresh_soon':
      return (
        `Measured ${d} days ago. Modelled retention today is ${pct}%. Still meaningful, but ` +
        'the holder would benefit from a short revalidation session to restore it to full ' +
        'strength.'
      );
    case 'revalidation_required':
      return (
        `Measured ${d} days ago. Modelled retention today is ${pct}%. This credential ` +
        'documents what was demonstrated at the time of assessment; it should not be read as ' +
        'a claim about present ability until the holder revalidates.'
      );
  }
}

/**
 * Revalidation: a short, targeted assessment that restores a decayed credential.
 *
 * Deliberately much cheaper than the original — it targets only the concepts
 * that actually decayed, which is typically a small minority. This is what makes
 * a living credential practical rather than punitive, and it creates a recurring
 * reason to return that has nothing to do with streaks or notifications.
 */
export function revalidationScope(
  snapshot: RetentionSnapshot,
  model: DecayModel,
  threshold = 0.75,
): readonly UUID[] {
  const scope: UUID[] = [];
  const days = snapshot.daysSinceIssue;

  for (const [conceptId, stability] of Object.entries(model.conceptStability)) {
    if (retrievability(days, stability) < threshold) scope.push(conceptId);
  }
  return scope;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
