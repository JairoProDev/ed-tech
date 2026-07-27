/**
 * Curriculum loading.
 *
 * The concept graph for a program is read once and cached in-process. It changes
 * only when a curriculum is re-imported, which happens at deploy time, while it
 * is read on every single item selection. Rebuilding it per request would mean
 * three queries and a graph construction on the hot path.
 */

import { ConceptGraph } from '@diveredu/domain/curriculum';
import type { ExamBlueprint, ProgramConcept, UUID } from '@diveredu/domain';
import type { Db } from '@diveredu/db';
import type { RetentionObjective } from '@diveredu/db';

export interface ProgramContext {
  readonly programId: UUID;
  readonly slug: string;
  readonly name: string;
  readonly kind: string;
  readonly objective: RetentionObjective;
  readonly institutionName: string;
  readonly graph: ConceptGraph;
  readonly programConcepts: ReadonlyMap<UUID, ProgramConcept>;
  readonly conceptNames: ReadonlyMap<UUID, string>;
  readonly scope: ReadonlySet<UUID>;
  readonly blueprint: ExamBlueprint | null;
  readonly totalPoints: number;
  readonly historicalCutoff: number | null;
  readonly nextExamDate: Date | null;
}

interface CacheEntry {
  context: ProgramContext;
  loadedAt: number;
}

const cache = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 5 * 60_000;

export function invalidateCurriculumCache(programId?: string): void {
  if (programId) cache.delete(programId);
  else cache.clear();
}

export async function loadProgramContext(db: Db, programId: UUID): Promise<ProgramContext> {
  const cached = cache.get(programId);
  if (cached && Date.now() - cached.loadedAt < CACHE_TTL_MS) return cached.context;

  const program = await db
    .selectFrom('programs')
    .innerJoin('institutions', 'institutions.id', 'programs.institution_id')
    .select([
      'programs.id',
      'programs.slug',
      'programs.name',
      'programs.kind',
      'programs.objective',
      'programs.exam_blueprint',
      'institutions.name as institution_name',
    ])
    .where('programs.id', '=', programId)
    .executeTakeFirst();

  if (!program) throw new ProgramNotFoundError(programId);

  const mappings = await db
    .selectFrom('program_concepts')
    .innerJoin('concepts', 'concepts.id', 'program_concepts.concept_id')
    .select([
      'program_concepts.concept_id',
      'program_concepts.subject',
      'program_concepts.topic',
      'program_concepts.exam_frequency',
      'program_concepts.expected_points',
      'concepts.slug',
      'concepts.name',
      'concepts.domain',
      'concepts.difficulty_est',
      'concepts.median_time_to_mastery_min',
    ])
    .where('program_concepts.program_id', '=', programId)
    .execute();

  const conceptIds = mappings.map((m) => m.concept_id);

  // Load the edges among the concepts in scope. We deliberately do NOT load the
  // whole global graph: a program is a view, and a learner working toward
  // UNSAAC Group A should not have their item selection gated by prerequisites
  // that live entirely inside a medical curriculum.
  const edges =
    conceptIds.length === 0
      ? []
      : await db
          .selectFrom('concept_edges')
          .select(['from_concept', 'to_concept', 'edge_type', 'strength'])
          .where('from_concept', 'in', conceptIds)
          .where('to_concept', 'in', conceptIds)
          .execute();

  const graph = ConceptGraph.build({
    nodes: mappings.map((m) => ({
      id: m.concept_id,
      slug: m.slug,
      name: m.name,
      domain: m.domain,
      difficultyEst: m.difficulty_est,
      medianTimeToMasteryMin: m.median_time_to_mastery_min,
    })),
    edges: edges.map((e) => ({
      from: e.from_concept,
      to: e.to_concept,
      type: e.edge_type,
      strength: e.strength,
    })),
  });

  const programConcepts = new Map<UUID, ProgramConcept>();
  const conceptNames = new Map<UUID, string>();
  let totalPoints = 0;

  for (const m of mappings) {
    programConcepts.set(m.concept_id, {
      conceptId: m.concept_id,
      subject: m.subject,
      topic: m.topic,
      examFrequency: m.exam_frequency,
      expectedPoints: m.expected_points,
    });
    conceptNames.set(m.concept_id, m.name);
    totalPoints += m.expected_points;
  }

  const [cutoff, examDate] = await Promise.all([
    db
      .selectFrom('program_cutoffs')
      .select('cutoff')
      .where('program_id', '=', programId)
      .orderBy('year', 'desc')
      .orderBy('period', 'desc')
      .limit(1)
      .executeTakeFirst(),
    db
      .selectFrom('program_exam_dates')
      .select('exam_date')
      .where('program_id', '=', programId)
      .where('exam_date', '>=', new Date().toISOString().slice(0, 10) as unknown as Date)
      .orderBy('exam_date', 'asc')
      .limit(1)
      .executeTakeFirst(),
  ]);

  const context: ProgramContext = {
    programId,
    slug: program.slug,
    name: program.name,
    kind: program.kind,
    objective: program.objective,
    institutionName: program.institution_name,
    graph,
    programConcepts,
    conceptNames,
    scope: new Set(conceptIds),
    blueprint: program.exam_blueprint as ExamBlueprint | null,
    totalPoints,
    historicalCutoff: cutoff ? Number(cutoff.cutoff) : null,
    nextExamDate: examDate ? new Date(String(examDate.exam_date)) : null,
  };

  cache.set(programId, { context, loadedAt: Date.now() });
  return context;
}

export class ProgramNotFoundError extends Error {
  constructor(programId: string) {
    super(`program ${programId} not found`);
    this.name = 'ProgramNotFoundError';
  }
}
