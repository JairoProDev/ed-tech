/**
 * Degree progress and credit award.
 *
 * Converts continuous mastery evidence into the discrete academic currency
 * institutions actually transact in: credits, units, transcripts.
 *
 * The impedance mismatch this resolves is real and has blocked online education
 * from counting for anything for twenty years. Universities award credit for
 * TIME SERVED (a semester of attendance) plus a pass mark on a single terminal
 * exam. We measure CONTINUOUS DEMONSTRATED COMPETENCE. Ours is strictly more
 * information — but it is not denominated in a currency any registrar recognises,
 * so it is worth nothing to a learner who needs a transcript.
 *
 * This module performs the conversion, and does it conservatively. A credit
 * awarded on thin evidence is a credit that gets a partnership terminated, and
 * one terminated partnership costs more than a hundred cautiously withheld
 * credits.
 */

import { clamp } from '../math/stats.js';
import { assessEligibility, type EvidenceSummary } from '../credential/living-credential.js';
import { REMOTE_MODES, type CreditUnit, type LearningOutcome } from './delivery-mode.js';
import type { MasteryState, UUID } from '../types.js';

export type UnitStatus =
  | 'not_started'
  | 'in_progress'
  | 'evidence_complete'
  | 'awarded'
  | 'requires_in_person'
  | 'blocked';

export interface OutcomeProgress {
  readonly code: string;
  readonly statement: string;
  readonly mastery: number;
  readonly masterySe: number;
  readonly deliverableRemotely: boolean;
  readonly met: boolean;
  readonly blockedReason: string | null;
}

export interface UnitProgress {
  readonly code: string;
  readonly title: string;
  readonly credits: number;
  readonly status: UnitStatus;
  /** 0..1 across remote-deliverable outcomes only. */
  readonly remoteCompletion: number;
  /** Credits earnable on-platform for this unit. */
  readonly earnableCredits: number;
  readonly creditsAwarded: number;
  readonly outcomes: readonly OutcomeProgress[];
  readonly requiresProctoredAssessment: boolean;
  readonly narrative: string;
}

export interface DegreeProgress {
  readonly programCode: string;
  readonly totalCredits: number;
  /** Total credits this platform can ever award for this qualification. */
  readonly platformEarnableCredits: number;
  readonly creditsAwarded: number;
  readonly creditsInProgress: number;
  /** Awarded ÷ total. The number the learner sees. */
  readonly completionFraction: number;
  /** Awarded ÷ platform-earnable. How much of OUR part is done. */
  readonly platformCompletionFraction: number;
  readonly units: readonly UnitProgress[];
  readonly nextUnits: readonly string[];
  readonly narrative: string;
}

/** Mastery an outcome must reach before it counts toward credit. */
export const OUTCOME_MASTERY_THRESHOLD = 0.82;
/** Maximum uncertainty tolerated on a credit-bearing outcome. */
export const OUTCOME_MAX_SE = 0.1;

export interface ProgressInput {
  readonly programCode: string;
  readonly units: readonly CreditUnit[];
  /** Concept slug -> concept id, from the compiled curriculum. */
  readonly conceptIdBySlug: ReadonlyMap<string, UUID>;
  readonly mastery: ReadonlyMap<UUID, MasteryState>;
  /** Units already formally awarded, e.g. by a partner institution. */
  readonly awardedUnitCodes: ReadonlySet<string>;
  /** Proctored evidence available per unit code. */
  readonly proctoredItemsByUnit: ReadonlyMap<string, number>;
}

export function computeDegreeProgress(input: ProgressInput): DegreeProgress {
  const unitProgress: UnitProgress[] = [];
  let totalCredits = 0;
  let platformEarnable = 0;
  let awarded = 0;
  let inProgress = 0;

  // Units must be visited in prerequisite order. A unit awarded during this pass
  // unblocks its dependents, and processing them in declaration order would
  // report a satisfied prerequisite as still blocking.
  const completedUnits = new Set(input.awardedUnitCodes);

  for (const unit of orderUnitsByPrerequisites(input.units)) {
    const p = computeUnitProgress(unit, input, completedUnits);
    unitProgress.push(p);
    totalCredits += unit.credits;
    platformEarnable += p.earnableCredits;
    awarded += p.creditsAwarded;
    if (p.status === 'in_progress' || p.status === 'evidence_complete') {
      inProgress += p.earnableCredits - p.creditsAwarded;
    }
  }

  const nextUnits = unitProgress
    .filter((u) => u.status === 'not_started' || u.status === 'in_progress')
    .filter((u) => {
      const unit = input.units.find((x) => x.code === u.code);
      if (!unit) return false;
      return unit.prerequisiteUnits.every((pr) => completedUnits.has(pr));
    })
    .slice(0, 5)
    .map((u) => u.code);

  return {
    programCode: input.programCode,
    totalCredits: round2(totalCredits),
    platformEarnableCredits: round2(platformEarnable),
    creditsAwarded: round2(awarded),
    creditsInProgress: round2(inProgress),
    completionFraction: totalCredits > 0 ? round4(awarded / totalCredits) : 0,
    platformCompletionFraction: platformEarnable > 0 ? round4(awarded / platformEarnable) : 0,
    units: unitProgress,
    nextUnits,
    narrative: degreeNarrative(totalCredits, platformEarnable, awarded),
  };
}

/**
 * Kahn's algorithm over unit prerequisites.
 *
 * Falls back to declaration order for any unit caught in a cycle rather than
 * throwing: a malformed curriculum should degrade a progress report, not take
 * down a learner's dashboard. The curriculum linter is where cycles are surfaced
 * and blocked, at authoring time.
 */
function orderUnitsByPrerequisites(units: readonly CreditUnit[]): readonly CreditUnit[] {
  const byCode = new Map(units.map((u) => [u.code, u]));
  const ordered: CreditUnit[] = [];
  const placed = new Set<string>();

  let progressed = true;
  while (progressed && ordered.length < units.length) {
    progressed = false;
    for (const unit of units) {
      if (placed.has(unit.code)) continue;
      const ready = unit.prerequisiteUnits.every((pr) => !byCode.has(pr) || placed.has(pr));
      if (!ready) continue;
      ordered.push(unit);
      placed.add(unit.code);
      progressed = true;
    }
  }

  for (const unit of units) {
    if (!placed.has(unit.code)) ordered.push(unit);
  }
  return ordered;
}

function computeUnitProgress(
  unit: CreditUnit,
  input: ProgressInput,
  completedUnits: Set<string>,
): UnitProgress {
  const outcomes: OutcomeProgress[] = [];

  let remoteHours = 0;
  let remoteHoursMet = 0;
  let totalHours = 0;
  let requiresProctored = false;

  for (const outcome of unit.outcomes) {
    totalHours += outcome.notionalHours;
    const deliverable = REMOTE_MODES.has(outcome.deliveryMode);
    if (outcome.assessment === 'proctored_required') requiresProctored = true;

    const { mastery, masterySe } = aggregateOutcomeMastery(outcome, input);
    const met = deliverable && mastery >= OUTCOME_MASTERY_THRESHOLD && masterySe <= OUTCOME_MAX_SE;

    if (deliverable) {
      remoteHours += outcome.notionalHours;
      if (met) remoteHoursMet += outcome.notionalHours;
    }

    outcomes.push({
      code: outcome.code,
      statement: outcome.statement,
      mastery: round3(mastery),
      masterySe: round3(masterySe),
      deliverableRemotely: deliverable,
      met,
      blockedReason: outcomeBlockReason(outcome, deliverable, mastery, masterySe),
    });
  }

  const remoteFraction = totalHours > 0 ? remoteHours / totalHours : 0;
  const earnableCredits = unit.credits * remoteFraction;
  const remoteCompletion = remoteHours > 0 ? remoteHoursMet / remoteHours : 0;

  const prereqsMet = unit.prerequisiteUnits.every((pr) => completedUnits.has(pr));
  const proctoredAvailable = input.proctoredItemsByUnit.get(unit.code) ?? 0;

  const status = determineStatus({
    alreadyAwarded: input.awardedUnitCodes.has(unit.code),
    prereqsMet,
    remoteFraction,
    remoteCompletion,
    requiresProctored,
    proctoredAvailable,
  });

  // Credit is awarded on evidence completeness, never partially — a registrar
  // cannot record "0.6 of a unit". Partial progress is visible in the UI and
  // meaningless on a transcript.
  const creditsAwarded = status === 'awarded' ? earnableCredits : 0;
  if (status === 'awarded') completedUnits.add(unit.code);

  return {
    code: unit.code,
    title: unit.title,
    credits: unit.credits,
    status,
    remoteCompletion: round4(remoteCompletion),
    earnableCredits: round2(earnableCredits),
    creditsAwarded: round2(creditsAwarded),
    outcomes,
    requiresProctoredAssessment: requiresProctored,
    narrative: unitNarrative(unit, status, remoteFraction, remoteCompletion, proctoredAvailable),
  };
}

/**
 * Aggregate mastery over the concepts evidencing one outcome.
 *
 * We take the MINIMUM, not the mean. An outcome is only demonstrated if every
 * concept underpinning it is demonstrated — averaging would let strength in four
 * concepts paper over ignorance of a fifth, which for "recognises the
 * contraindications of beta-blockade" is exactly the failure that must not be
 * allowed to pass.
 */
function aggregateOutcomeMastery(
  outcome: LearningOutcome,
  input: ProgressInput,
): { mastery: number; masterySe: number } {
  if (outcome.conceptSlugs.length === 0) return { mastery: 0, masterySe: 0.5 };

  let minMastery = 1;
  let worstSe = 0;

  for (const slug of outcome.conceptSlugs) {
    const conceptId = input.conceptIdBySlug.get(slug);
    const state = conceptId ? input.mastery.get(conceptId) : undefined;
    const m = state?.mastery ?? 0;
    const se = state?.masterySe ?? 0.5;
    if (m < minMastery) minMastery = m;
    if (se > worstSe) worstSe = se;
  }

  return { mastery: clamp(minMastery, 0, 1), masterySe: clamp(worstSe, 0, 1) };
}

function determineStatus(params: {
  alreadyAwarded: boolean;
  prereqsMet: boolean;
  remoteFraction: number;
  remoteCompletion: number;
  requiresProctored: boolean;
  proctoredAvailable: number;
}): UnitStatus {
  if (params.alreadyAwarded) return 'awarded';
  if (params.remoteFraction <= 0.001) return 'requires_in_person';
  if (!params.prereqsMet) return 'blocked';

  if (params.remoteCompletion >= 0.999) {
    if (params.requiresProctored && params.proctoredAvailable < 30) return 'evidence_complete';
    return 'awarded';
  }
  if (params.remoteCompletion > 0) return 'in_progress';
  return 'not_started';
}

function outcomeBlockReason(
  outcome: LearningOutcome,
  deliverable: boolean,
  mastery: number,
  se: number,
): string | null {
  if (!deliverable) {
    return `Requires ${outcome.deliveryMode === 'in_person_clinical' ? 'supervised clinical placement' : 'attendance at a physical facility'}. This platform cannot award credit for it, and does not claim to.`;
  }
  if (mastery < OUTCOME_MASTERY_THRESHOLD) {
    return `Mastery ${(mastery * 100).toFixed(0)}% is below the ${(OUTCOME_MASTERY_THRESHOLD * 100).toFixed(0)}% required for credit.`;
  }
  if (se > OUTCOME_MAX_SE) {
    return `Mastery is high but uncertain (±${(se * 100).toFixed(0)}%). More evidence is needed before credit can be awarded.`;
  }
  return null;
}

function unitNarrative(
  unit: CreditUnit,
  status: UnitStatus,
  remoteFraction: number,
  remoteCompletion: number,
  proctoredAvailable: number,
): string {
  switch (status) {
    case 'awarded':
      return `${unit.credits} credits awarded on demonstrated competence across all remotely deliverable outcomes.`;
    case 'evidence_complete':
      return (
        'All outcomes demonstrated in practice. A proctored assessment is required before ' +
        `credit can be recorded (${proctoredAvailable} of 30 proctored items on file).`
      );
    case 'requires_in_person':
      return 'Every outcome in this unit requires physical presence. It must be completed at a partner institution.';
    case 'blocked':
      return `Prerequisite units not yet complete: ${unit.prerequisiteUnits.join(', ')}.`;
    case 'in_progress':
      return (
        `${(remoteCompletion * 100).toFixed(0)}% of the remotely deliverable outcomes are ` +
        `demonstrated. This unit is ${(remoteFraction * 100).toFixed(0)}% deliverable here.`
      );
    case 'not_started':
      return `Not yet started. ${(remoteFraction * 100).toFixed(0)}% of this unit is deliverable on this platform.`;
  }
}

function degreeNarrative(total: number, earnable: number, awarded: number): string {
  const ceilingPct = total > 0 ? (earnable / total) * 100 : 0;
  const donePct = total > 0 ? (awarded / total) * 100 : 0;

  return (
    `${ceilingPct.toFixed(1)}% of this qualification (${earnable.toFixed(0)} of ` +
    `${total.toFixed(0)} credits) is deliverable and assessable on this platform. The ` +
    `remainder requires facilities or supervised placement and must be completed with a ` +
    `partner institution. You have been awarded ${awarded.toFixed(0)} credits, ` +
    `${donePct.toFixed(1)}% of the full qualification.`
  );
}

/**
 * A transcript line.
 *
 * Deliberately shaped to be machine-ingestible by a registrar, and to carry
 * enough provenance that a receiving institution can audit any single line
 * without contacting us. That auditability is the whole basis on which credit
 * transfer becomes possible.
 */
export interface TranscriptEntry {
  readonly unitCode: string;
  readonly unitTitle: string;
  readonly credits: number;
  readonly awardedAt: string;
  readonly masteryAtAward: number;
  readonly evidenceItems: number;
  readonly proctoredItems: number;
  readonly integrityIndex: number;
  readonly outcomeCodes: readonly string[];
  /** Content hash of the underlying evidence set, for tamper-evidence. */
  readonly evidenceDigest: string;
}

export function buildTranscript(
  progress: DegreeProgress,
  evidence: EvidenceSummary,
  awardedAt: Date,
  digestFor: (unitCode: string) => string,
): readonly TranscriptEntry[] {
  const eligibility = assessEligibility(evidence);

  return progress.units
    .filter((u) => u.status === 'awarded' && u.creditsAwarded > 0)
    .map((u) => ({
      unitCode: u.code,
      unitTitle: u.title,
      credits: u.creditsAwarded,
      awardedAt: awardedAt.toISOString(),
      masteryAtAward: eligibility.aggregateMastery,
      evidenceItems: evidence.totalEvidenceItems,
      proctoredItems: evidence.proctoredItems,
      integrityIndex: evidence.integrityIndex,
      outcomeCodes: u.outcomes.filter((o) => o.met).map((o) => o.code),
      evidenceDigest: digestFor(u.code),
    }));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
