/**
 * Curriculum compiler and linter.
 *
 * Reads YAML curricula, validates them against the schema AND against the
 * semantic rules that a schema cannot express, then emits a normalised form
 * ready for database import.
 *
 * The linter is the important half. A curriculum that parses but is wrong —
 * a prerequisite cycle, an outcome claiming remote delivery while describing a
 * dissection, a concept referenced but never defined — produces a system that
 * fails silently and confusingly, months later, for one learner at a time.
 * Catching it in CI costs seconds.
 */

import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { ConceptGraph, CycleError } from '@diveredu/domain/curriculum';
import {
  computeDeliverability,
  validateClassification,
  type CreditUnit,
  type DeliverabilityReport,
  type LearningOutcome,
} from '@diveredu/domain/accreditation';
import { curriculumFileSchema, type CurriculumFile, type ProgramSpec } from './schema.js';

export interface CurriculumIssue {
  readonly file: string;
  readonly severity: 'error' | 'warning';
  readonly message: string;
}

export interface PhaseDeliverability {
  readonly label: string;
  readonly years: readonly number[];
  readonly credits: number;
  readonly hours: number;
  readonly remoteFraction: number;
}

export interface CompiledCurriculum {
  readonly file: string;
  readonly spec: CurriculumFile;
  readonly deliverability: ReadonlyMap<string, DeliverabilityReport>;
  /** Per-year-phase breakdown. See `deliverabilityByPhase` for why this matters. */
  readonly phases: ReadonlyMap<string, readonly PhaseDeliverability[]>;
}

/**
 * Deliverability broken down by phase of study.
 *
 * The single aggregate figure for a professional degree is misleading in a way
 * that matters commercially and pedagogically. A medical degree comes out at
 * roughly 43% remote — but that number is dominated by ~2,700 hours of
 * internship in the final years, which is 0% remote and always will be.
 *
 * The distribution is what is actionable: the pre-clinical phase is around 80%
 * deliverable. That means a learner can complete most of three years before ever
 * needing a hospital placement, which is precisely the bottleneck that caps
 * medical school enrolment in every country. Reporting only the aggregate hides
 * the finding.
 */
export function deliverabilityByPhase(
  program: ProgramSpec,
): readonly PhaseDeliverability[] {
  if (program.units.length === 0) return [];

  const maxYear = Math.max(...program.units.map((u) => u.year));

  // Phase boundaries are derived from the shape of the programme rather than
  // hard-coded to medicine, so this works for engineering or law too.
  const phases: { label: string; years: number[] }[] =
    maxYear >= 6
      ? [
          { label: 'Pre-clinical / foundational', years: range(1, Math.min(3, maxYear)) },
          { label: 'Clinical coursework', years: range(4, Math.max(4, maxYear - 2)) },
          { label: 'Internship / placement', years: range(Math.max(5, maxYear - 1), maxYear) },
        ]
      : [
          { label: 'Early years', years: range(1, Math.ceil(maxYear / 2)) },
          { label: 'Later years', years: range(Math.ceil(maxYear / 2) + 1, maxYear) },
        ];

  const out: PhaseDeliverability[] = [];
  for (const phase of phases) {
    const yearSet = new Set(phase.years);
    const units = program.units.filter((u) => yearSet.has(u.year));
    if (units.length === 0) continue;

    const report = computeDeliverability(toDomainUnits({ ...program, units }));
    out.push({
      label: phase.label,
      years: phase.years,
      credits: report.totalCredits,
      hours: report.totalHours,
      remoteFraction: report.remoteDeliverableFraction,
    });
  }
  return out;
}

function range(from: number, to: number): number[] {
  const out: number[] = [];
  for (let i = from; i <= to; i++) out.push(i);
  return out;
}

export interface CompileResult {
  readonly curricula: readonly CompiledCurriculum[];
  readonly issues: readonly CurriculumIssue[];
  /** Every concept slug defined across all files, with its defining file. */
  readonly conceptIndex: ReadonlyMap<string, string>;
  readonly ok: boolean;
}

export async function loadCurriculumDirectory(dir: string): Promise<CompileResult> {
  const entries = (await readdir(dir)).filter(
    (f) => f.endsWith('.yaml') || f.endsWith('.yml'),
  );

  const issues: CurriculumIssue[] = [];
  const parsed: { file: string; spec: CurriculumFile }[] = [];

  for (const entry of entries.sort()) {
    const file = basename(entry);
    let raw: unknown;
    try {
      raw = parseYaml(await readFile(join(dir, entry), 'utf8'));
    } catch (error) {
      issues.push({
        file,
        severity: 'error',
        message: `YAML parse failed: ${error instanceof Error ? error.message : String(error)}`,
      });
      continue;
    }

    const result = curriculumFileSchema.safeParse(raw);
    if (!result.success) {
      for (const issue of result.error.issues) {
        issues.push({
          file,
          severity: 'error',
          message: `${issue.path.join('.') || '(root)'}: ${issue.message}`,
        });
      }
      continue;
    }
    parsed.push({ file, spec: result.data });
  }

  // ── Cross-file concept index ──
  const conceptIndex = new Map<string, string>();
  for (const { file, spec } of parsed) {
    for (const concept of spec.conceptGraph) {
      const existing = conceptIndex.get(concept.slug);
      if (existing !== undefined && existing !== file) {
        issues.push({
          file,
          severity: 'error',
          message:
            `concept '${concept.slug}' is defined in both ${existing} and ${file}. ` +
            'A concept is authored once and referenced everywhere else.',
        });
        continue;
      }
      conceptIndex.set(concept.slug, file);
    }
  }

  // ── Per-file semantic validation ──
  const compiled: CompiledCurriculum[] = [];
  for (const { file, spec } of parsed) {
    const fileIssues = validateSemantics(file, spec, conceptIndex);
    issues.push(...fileIssues);

    const deliverability = new Map<string, DeliverabilityReport>();
    const phases = new Map<string, readonly PhaseDeliverability[]>();
    for (const program of spec.programs) {
      if (program.units.length === 0) continue;
      deliverability.set(program.slug, computeDeliverability(toDomainUnits(program)));
      phases.set(program.slug, deliverabilityByPhase(program));
    }
    compiled.push({ file, spec, deliverability, phases });
  }

  // ── Global graph validation ──
  issues.push(...validateGlobalGraph(parsed));

  return {
    curricula: compiled,
    issues,
    conceptIndex,
    ok: !issues.some((i) => i.severity === 'error'),
  };
}

function validateSemantics(
  file: string,
  spec: CurriculumFile,
  conceptIndex: ReadonlyMap<string, string>,
): CurriculumIssue[] {
  const issues: CurriculumIssue[] = [];
  const err = (message: string) => issues.push({ file, severity: 'error', message });
  const warn = (message: string) => issues.push({ file, severity: 'warning', message });

  const localSlugs = new Set(spec.conceptGraph.map((c) => c.slug));
  const known = (slug: string) => localSlugs.has(slug) || conceptIndex.has(slug);

  // ── Concept references resolve ──
  for (const concept of spec.conceptGraph) {
    for (const prereq of concept.prerequisites) {
      if (!known(prereq)) {
        err(`concept '${concept.slug}' requires unknown prerequisite '${prereq}'`);
      }
    }
    for (const rel of concept.related) {
      if (!known(rel)) {
        err(`concept '${concept.slug}' relates to unknown concept '${rel}'`);
      }
    }
  }

  for (const program of spec.programs) {
    // ── Program concept references resolve ──
    for (const pc of program.concepts) {
      if (!known(pc.slug)) {
        err(`program '${program.slug}' maps unknown concept '${pc.slug}'`);
      }
    }

    // ── Blueprint subjects are actually covered ──
    if (program.examBlueprint) {
      const mappedSubjects = new Set(program.concepts.map((c) => c.subject));
      for (const section of program.examBlueprint.sections) {
        if (!mappedSubjects.has(section.subject)) {
          warn(
            `program '${program.slug}': exam section '${section.subject}' has no mapped ` +
              'concepts, so those items will be forecast as pure guessing',
          );
        }
      }

      // Expected points should roughly reconcile with the blueprint's own maths.
      const availablePoints =
        program.examBlueprint.totalItems * program.examBlueprint.scoring.correct;
      const declaredPoints = program.concepts.reduce((a, c) => a + c.expectedPoints, 0);
      if (declaredPoints > availablePoints * 1.5) {
        err(
          `program '${program.slug}': concept expectedPoints sum to ${declaredPoints} but the ` +
            `exam is worth at most ${availablePoints}. Prioritisation will be nonsense.`,
        );
      }
    }

    // ── Objective matches program kind ──
    if (program.kind === 'degree' && program.objective === 'exam_peak') {
      err(
        `program '${program.slug}' is a degree using the 'exam_peak' objective. That schedules ` +
          'knowledge to peak on a date and decay afterwards, which for a professional ' +
          "qualification produces exactly the graduate this platform exists to stop producing. " +
          "Use 'durable'.",
      );
    }
    if (program.kind === 'admission_exam' && program.objective !== 'exam_peak') {
      warn(
        `program '${program.slug}' is an admission exam not using 'exam_peak'; retention will ` +
          'not be timed to the exam date',
      );
    }
    if (program.kind === 'school_grade' && program.objective === 'exam_peak') {
      warn(
        `program '${program.slug}' is a school grade using 'exam_peak'; 'progression' keeps ` +
          'material retained well enough to support next year rather than peaking once',
      );
    }

    // ── Accreditation validation ──
    if (program.units.length > 0) {
      const domainUnits = toDomainUnits(program);
      for (const problem of validateClassification(domainUnits)) {
        err(`program '${program.slug}': ${problem}`);
      }

      for (const unit of program.units) {
        for (const outcome of unit.outcomes) {
          for (const conceptSlug of outcome.concepts) {
            if (!known(conceptSlug)) {
              err(
                `outcome ${outcome.code} in unit ${unit.code} maps unknown concept ` +
                  `'${conceptSlug}'`,
              );
            }
          }
        }
      }

      const report = computeDeliverability(domainUnits);
      if (report.remoteDeliverableFraction === 0) {
        warn(
          `program '${program.slug}' has no remotely deliverable content; the platform can ` +
            'award nothing for it',
        );
      }
    }

    // ── Exam dates in the past ──
    const today = new Date().toISOString().slice(0, 10);
    const future = program.examDates.filter((d) => d >= today);
    if (program.kind === 'admission_exam' && program.examDates.length > 0 && future.length === 0) {
      warn(
        `program '${program.slug}': every listed exam date is in the past, so learners cannot ` +
          'set a target date',
      );
    }
  }

  return issues;
}

/**
 * Validate the union of every concept graph across all files.
 *
 * Cycles are the failure that must be caught here rather than at runtime: a
 * prerequisite cycle deadlocks the scheduler, and because it can span two files
 * authored by different people, no single-file check would find it.
 */
function validateGlobalGraph(
  parsed: readonly { file: string; spec: CurriculumFile }[],
): CurriculumIssue[] {
  const issues: CurriculumIssue[] = [];

  const nodes = new Map<string, { id: string; slug: string; name: string; domain: string }>();
  for (const { spec } of parsed) {
    for (const concept of spec.conceptGraph) {
      nodes.set(concept.slug, {
        id: concept.slug,
        slug: concept.slug,
        name: concept.name,
        domain: concept.domain,
      });
    }
  }

  const edges: { from: string; to: string; type: 'prerequisite' | 'related'; strength: number }[] =
    [];
  for (const { file, spec } of parsed) {
    for (const concept of spec.conceptGraph) {
      for (const prereq of concept.prerequisites) {
        if (!nodes.has(prereq)) continue;
        edges.push({ from: prereq, to: concept.slug, type: 'prerequisite', strength: 1 });
      }
      for (const rel of concept.related) {
        if (!nodes.has(rel)) continue;
        // Deduplicate: `related` is symmetric, so A->B and B->A are one edge.
        if (concept.slug < rel) {
          edges.push({ from: concept.slug, to: rel, type: 'related', strength: 0.5 });
        }
      }
      void file;
    }
  }

  try {
    ConceptGraph.build({
      nodes: [...nodes.values()].map((n) => ({
        ...n,
        difficultyEst: null,
        medianTimeToMasteryMin: null,
      })),
      edges,
    });
  } catch (error) {
    if (error instanceof CycleError) {
      issues.push({
        file: '(global)',
        severity: 'error',
        message:
          `prerequisite cycle across the combined concept graph: ${error.cycle.join(' -> ')}. ` +
          'A cycle deadlocks the scheduler: no concept in it can ever become available.',
      });
    } else {
      issues.push({
        file: '(global)',
        severity: 'error',
        message: `concept graph invalid: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }

  // Orphan detection: a concept nothing references and that references nothing
  // is usually a typo in a slug rather than a deliberate isolate.
  const referenced = new Set<string>();
  for (const edge of edges) {
    referenced.add(edge.from);
    referenced.add(edge.to);
  }
  const mapped = new Set<string>();
  for (const { spec } of parsed) {
    for (const program of spec.programs) {
      for (const pc of program.concepts) mapped.add(pc.slug);
      for (const unit of program.units) {
        for (const outcome of unit.outcomes) {
          for (const c of outcome.concepts) mapped.add(c);
        }
      }
    }
  }
  for (const slug of nodes.keys()) {
    if (!referenced.has(slug) && !mapped.has(slug)) {
      issues.push({
        file: '(global)',
        severity: 'warning',
        message: `concept '${slug}' is isolated: no prerequisites, no dependents, no program maps it`,
      });
    }
  }

  return issues;
}

function toDomainUnits(program: ProgramSpec): CreditUnit[] {
  return program.units.map(
    (unit): CreditUnit => ({
      code: unit.code,
      title: unit.title,
      credits: unit.credits,
      year: unit.year,
      prerequisiteUnits: unit.prerequisiteUnits,
      outcomes: unit.outcomes.map(
        (o): LearningOutcome => ({
          code: o.code,
          statement: o.statement,
          deliveryMode: o.deliveryMode,
          assessment: o.assessment,
          rationale: o.rationale,
          conceptSlugs: o.concepts,
          notionalHours: o.notionalHours,
        }),
      ),
    }),
  );
}

export { toDomainUnits };
