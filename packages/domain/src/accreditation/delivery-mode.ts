/**
 * Delivery mode taxonomy — the honest ceiling.
 *
 * The founding question behind this module is: "why can't someone study most of
 * a medical degree online?" The answer is not "they can't" — it is that nobody
 * has ever done the work of separating what genuinely requires physical presence
 * from what merely inherits it by tradition.
 *
 * So we do that work explicitly. Every learning outcome in every curriculum is
 * classified by what it ACTUALLY requires, and the classification is auditable.
 *
 * This is the module that makes an honest claim possible. We will never assert
 * that a platform can teach someone to palpate an abdomen or intubate a patient.
 * We assert something narrower and far more defensible: that a large, precisely
 * measured, independently verifiable fraction of a degree does not require a
 * room — and that fraction has never been rigorously quantified, so institutions
 * default to assuming it is zero.
 *
 * Getting this taxonomy right is also our regulatory position. An accreditor
 * asking "how do you know this is deliverable remotely?" receives a per-outcome
 * answer with a rationale, not a marketing claim.
 */

export type DeliveryMode =
  /** Fully deliverable at distance, asynchronously. Theory, reasoning, recall. */
  | 'remote_async'
  /** Deliverable at distance but requires synchronous human interaction. */
  | 'remote_sync'
  /** Deliverable at distance with specialised hardware (VR haptics, simulators). */
  | 'remote_simulated'
  /** Requires physical presence at a facility: wet labs, cadaveric anatomy. */
  | 'in_person_facility'
  /** Requires supervised contact with real patients or real clients. */
  | 'in_person_clinical';

export const REMOTE_MODES: ReadonlySet<DeliveryMode> = new Set<DeliveryMode>([
  'remote_async',
  'remote_sync',
  'remote_simulated',
]);

export const DELIVERY_MODE_LABEL: Readonly<Record<DeliveryMode, string>> = Object.freeze({
  remote_async: 'Remote, asynchronous',
  remote_sync: 'Remote, scheduled with an instructor',
  remote_simulated: 'Remote, requires simulation hardware',
  in_person_facility: 'On-site facility required',
  in_person_clinical: 'Supervised clinical placement required',
});

/**
 * Evidence standard required to certify an outcome.
 *
 * Deliberately independent of delivery mode: something can be taught remotely
 * and still require proctored assessment, and this pairing is what an accreditor
 * actually cares about.
 */
export type AssessmentRequirement =
  | 'practice_sufficient'
  | 'proctored_required'
  | 'in_person_practical'
  | 'supervisor_attestation';

export interface LearningOutcome {
  readonly code: string;
  readonly statement: string;
  readonly deliveryMode: DeliveryMode;
  readonly assessment: AssessmentRequirement;
  /**
   * Why this outcome is classified as it is. Mandatory. An unjustified
   * classification is exactly the kind of claim that collapses under scrutiny,
   * and this field is what an external reviewer reads first.
   */
  readonly rationale: string;
  /** Concept slugs in the graph that evidence this outcome. */
  readonly conceptSlugs: readonly string[];
  /** Notional learning hours. Used to weight the deliverable fraction. */
  readonly notionalHours: number;
}

export interface CreditUnit {
  readonly code: string;
  readonly title: string;
  /** Academic credits, in the framework's own unit (ECTS, US credit hours, etc.). */
  readonly credits: number;
  readonly outcomes: readonly LearningOutcome[];
  /** Unit codes that must be completed first. */
  readonly prerequisiteUnits: readonly string[];
  readonly year: number;
}

export interface DeliverabilityReport {
  readonly totalCredits: number;
  readonly totalHours: number;
  /** Credits whose outcomes are entirely remote-deliverable. */
  readonly fullyRemoteCredits: number;
  /** Credits with a mix; the remote portion is counted proportionally by hours. */
  readonly partiallyRemoteCredits: number;
  readonly inPersonCredits: number;
  /** THE HEADLINE NUMBER: proportion of the qualification deliverable remotely. */
  readonly remoteDeliverableFraction: number;
  readonly byMode: Readonly<Record<DeliveryMode, number>>;
  readonly unitBreakdown: readonly UnitDeliverability[];
  /** Outcomes that block full remote delivery, ranked by hours. */
  readonly blockingOutcomes: readonly {
    unitCode: string;
    outcomeCode: string;
    statement: string;
    mode: DeliveryMode;
    hours: number;
  }[];
}

export interface UnitDeliverability {
  readonly code: string;
  readonly title: string;
  readonly credits: number;
  readonly remoteFraction: number;
  readonly classification: 'fully_remote' | 'hybrid' | 'in_person';
}

/**
 * Compute how much of a qualification we can genuinely deliver.
 *
 * Weighted by notional learning hours rather than credit count, because credits
 * are administratively assigned and hours reflect actual learning volume. A
 * 6-credit unit that is 80% lecture theory and 20% laboratory is 80%
 * deliverable, and reporting it as "hybrid, therefore excluded" would understate
 * what is achievable — the mistake almost every institution makes when it
 * considers this question at all.
 */
export function computeDeliverability(units: readonly CreditUnit[]): DeliverabilityReport {
  let totalCredits = 0;
  let totalHours = 0;
  let fullyRemoteCredits = 0;
  let partiallyRemoteCredits = 0;
  let inPersonCredits = 0;
  let remoteHours = 0;

  const byMode: Record<DeliveryMode, number> = {
    remote_async: 0,
    remote_sync: 0,
    remote_simulated: 0,
    in_person_facility: 0,
    in_person_clinical: 0,
  };

  const unitBreakdown: UnitDeliverability[] = [];
  const blocking: DeliverabilityReport['blockingOutcomes'][number][] = [];

  for (const unit of units) {
    if (unit.credits < 0) throw new RangeError(`unit ${unit.code}: credits must be non-negative`);
    totalCredits += unit.credits;

    let unitHours = 0;
    let unitRemoteHours = 0;

    for (const outcome of unit.outcomes) {
      if (outcome.notionalHours < 0) {
        throw new RangeError(`outcome ${outcome.code}: notionalHours must be non-negative`);
      }
      unitHours += outcome.notionalHours;
      byMode[outcome.deliveryMode] += outcome.notionalHours;

      if (REMOTE_MODES.has(outcome.deliveryMode)) {
        unitRemoteHours += outcome.notionalHours;
      } else {
        blocking.push({
          unitCode: unit.code,
          outcomeCode: outcome.code,
          statement: outcome.statement,
          mode: outcome.deliveryMode,
          hours: outcome.notionalHours,
        });
      }
    }

    totalHours += unitHours;
    remoteHours += unitRemoteHours;

    const remoteFraction = unitHours > 0 ? unitRemoteHours / unitHours : 0;
    const classification: UnitDeliverability['classification'] =
      remoteFraction >= 0.999 ? 'fully_remote' : remoteFraction <= 0.001 ? 'in_person' : 'hybrid';

    if (classification === 'fully_remote') fullyRemoteCredits += unit.credits;
    else if (classification === 'in_person') inPersonCredits += unit.credits;
    else partiallyRemoteCredits += unit.credits * remoteFraction;

    unitBreakdown.push({
      code: unit.code,
      title: unit.title,
      credits: unit.credits,
      remoteFraction: round4(remoteFraction),
      classification,
    });
  }

  blocking.sort((a, b) => b.hours - a.hours);

  return {
    totalCredits: round2(totalCredits),
    totalHours: round2(totalHours),
    fullyRemoteCredits: round2(fullyRemoteCredits),
    partiallyRemoteCredits: round2(partiallyRemoteCredits),
    inPersonCredits: round2(inPersonCredits),
    remoteDeliverableFraction: totalHours > 0 ? round4(remoteHours / totalHours) : 0,
    byMode: Object.freeze({
      remote_async: round2(byMode.remote_async),
      remote_sync: round2(byMode.remote_sync),
      remote_simulated: round2(byMode.remote_simulated),
      in_person_facility: round2(byMode.in_person_facility),
      in_person_clinical: round2(byMode.in_person_clinical),
    }),
    unitBreakdown,
    blockingOutcomes: blocking.slice(0, 25),
  };
}

/**
 * Validate a qualification's classification for internal consistency.
 *
 * Run in CI over every curriculum file. Catches the failure mode that would do
 * us the most reputational damage: an outcome quietly marked remote-deliverable
 * when its own statement describes a physical procedure. A single instance of
 * that, found by a journalist or an accreditor, costs more than the entire
 * remote-delivery claim is worth.
 */
export function validateClassification(units: readonly CreditUnit[]): readonly string[] {
  const problems: string[] = [];

  // Verbs that describe physical, hands-on performance on a real person or specimen.
  const PHYSICAL_VERBS = [
    'palpat',
    'auscultat',
    'dissect',
    'suture',
    'intubat',
    'cannulat',
    'venipunctur',
    'inject',
    'catheter',
    'titrat',
    'pipett',
    'cultur',
    'microtom',
    'percuss',
    'examine the patient',
    'physical examination',
  ];

  const seenCodes = new Set<string>();
  const seenUnits = new Set<string>();

  for (const unit of units) {
    if (seenUnits.has(unit.code)) problems.push(`duplicate unit code: ${unit.code}`);
    seenUnits.add(unit.code);

    if (unit.outcomes.length === 0) {
      problems.push(`unit ${unit.code} declares no learning outcomes`);
    }

    for (const outcome of unit.outcomes) {
      if (seenCodes.has(outcome.code)) {
        problems.push(`duplicate outcome code: ${outcome.code}`);
      }
      seenCodes.add(outcome.code);

      if (outcome.rationale.trim().length < 20) {
        problems.push(
          `outcome ${outcome.code} lacks a substantive delivery-mode rationale; every ` +
            'classification must be defensible to an external reviewer',
        );
      }

      if (REMOTE_MODES.has(outcome.deliveryMode)) {
        const lower = outcome.statement.toLowerCase();
        const hit = PHYSICAL_VERBS.find((v) => lower.includes(v));
        if (hit !== undefined) {
          problems.push(
            `outcome ${outcome.code} is classified '${outcome.deliveryMode}' but its statement ` +
              `contains '${hit}', which describes physical performance. Reclassify or reword.`,
          );
        }
      }

      if (outcome.conceptSlugs.length === 0 && REMOTE_MODES.has(outcome.deliveryMode)) {
        problems.push(
          `outcome ${outcome.code} is remote-deliverable but maps to no concepts, so no ` +
            'evidence can ever be produced for it',
        );
      }

      if (
        outcome.deliveryMode === 'in_person_clinical' &&
        outcome.assessment !== 'supervisor_attestation' &&
        outcome.assessment !== 'in_person_practical'
      ) {
        problems.push(
          `outcome ${outcome.code} requires clinical placement but its assessment is ` +
            `'${outcome.assessment}'; clinical competence needs direct observation`,
        );
      }
    }
  }

  // Prerequisite integrity.
  for (const unit of units) {
    for (const prereq of unit.prerequisiteUnits) {
      if (!seenUnits.has(prereq)) {
        problems.push(`unit ${unit.code} requires unknown prerequisite unit '${prereq}'`);
      }
    }
  }

  return problems;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
