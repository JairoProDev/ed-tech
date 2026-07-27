/**
 * Curriculum importer.
 *
 * Reads the YAML curricula, validates them through the linter, and upserts them
 * into the database. Idempotent: running it twice is a no-op, so it is safe in a
 * deploy pipeline.
 *
 * Refuses to import anything if the linter reports an error. A curriculum with a
 * prerequisite cycle or a miscounted blueprint will not merely behave oddly, it
 * will deadlock the scheduler or silently corrupt every score prediction for
 * that programme — and it will do so for one learner at a time, months later,
 * where nobody is watching.
 */

import { loadCurriculumDirectory, curriculaDir } from '@diveredu/curriculum';
import { resolve } from 'node:path';
import pg from 'pg';
import { Kysely, PostgresDialect } from 'kysely';
import type { Database } from '../src/schema.js';

const { Pool } = pg;

async function main(): Promise<void> {
  const connectionString = process.env['DATABASE_URL'];
  if (!connectionString) {
    console.error('DATABASE_URL is not set');
    process.exit(1);
  }

  // NOT cwd-relative. `pnpm --filter @diveredu/db run import` runs with the
  // working directory set to packages/db, where there is no curricula/.
  const dir = process.argv[2] ? resolve(process.argv[2]) : curriculaDir();

  console.log(`validating curricula in ${dir}`);
  const result = await loadCurriculumDirectory(dir);

  for (const issue of result.issues) {
    const prefix = issue.severity === 'error' ? 'ERROR  ' : 'warning';
    console[issue.severity === 'error' ? 'error' : 'warn'](
      `  ${prefix}  ${issue.file}: ${issue.message}`,
    );
  }

  if (!result.ok) {
    console.error('\nrefusing to import: fix the errors above first');
    process.exit(1);
  }

  console.log(
    `validated ${result.curricula.length} file(s), ${result.conceptIndex.size} concepts\n`,
  );

  const db = new Kysely<Database>({
    dialect: new PostgresDialect({ pool: new Pool({ connectionString }) }),
  });

  try {
    await db.transaction().execute(async (trx) => {
      // ── Pass 1: every concept across every file, before any edges. ──
      // Edges may cross files, so all nodes must exist first.
      const conceptIdBySlug = new Map<string, string>();

      for (const curriculum of result.curricula) {
        for (const concept of curriculum.spec.conceptGraph) {
          const row = await trx
            .insertInto('concepts')
            .values({
              slug: concept.slug,
              name: concept.name,
              summary: concept.summary ?? null,
              domain: concept.domain,
              safety_critical: concept.safetyCritical,
              status: 'active',
            })
            .onConflict((oc) =>
              oc.column('slug').doUpdateSet({
                name: concept.name,
                summary: concept.summary ?? null,
                domain: concept.domain,
                safety_critical: concept.safetyCritical,
                updated_at: new Date(),
              }),
            )
            .returning(['id', 'slug'])
            .executeTakeFirstOrThrow();
          conceptIdBySlug.set(row.slug, row.id);
        }
      }
      console.log(`  concepts: ${conceptIdBySlug.size}`);

      // ── Pass 2: edges. ──
      let edgeCount = 0;
      for (const curriculum of result.curricula) {
        for (const concept of curriculum.spec.conceptGraph) {
          const toId = conceptIdBySlug.get(concept.slug);
          if (!toId) continue;

          for (const prereqSlug of concept.prerequisites) {
            const fromId = conceptIdBySlug.get(prereqSlug);
            if (!fromId) continue;
            await trx
              .insertInto('concept_edges')
              .values({
                from_concept: fromId,
                to_concept: toId,
                edge_type: 'prerequisite',
                strength: 1.0,
              })
              .onConflict((oc) => oc.doNothing())
              .execute();
            edgeCount++;
          }

          for (const relSlug of concept.related) {
            const otherId = conceptIdBySlug.get(relSlug);
            if (!otherId || otherId === toId) continue;
            await trx
              .insertInto('concept_edges')
              .values({
                from_concept: toId,
                to_concept: otherId,
                edge_type: 'related',
                strength: 0.5,
              })
              .onConflict((oc) => oc.doNothing())
              .execute();
            edgeCount++;
          }
        }
      }
      console.log(`  edges: ${edgeCount}`);

      // ── Pass 3: institutions, programmes, mappings, units. ──
      let programCount = 0;
      let unitCount = 0;
      let outcomeCount = 0;

      for (const curriculum of result.curricula) {
        const inst = curriculum.spec.institution;
        const institution = await trx
          .insertInto('institutions')
          .values({
            slug: inst.slug,
            name: inst.name,
            kind: inst.kind,
            country: inst.country,
            region: inst.region ?? null,
            website_url: inst.websiteUrl ?? null,
          })
          .onConflict((oc) =>
            oc.column('slug').doUpdateSet({
              name: inst.name,
              kind: inst.kind,
              country: inst.country,
              region: inst.region ?? null,
            }),
          )
          .returning('id')
          .executeTakeFirstOrThrow();

        for (const program of curriculum.spec.programs) {
          const programRow = await trx
            .insertInto('programs')
            .values({
              institution_id: institution.id,
              slug: program.slug,
              name: program.name,
              kind: program.kind,
              admission_mode: program.admissionMode ?? null,
              objective: program.objective,
              exam_blueprint: program.examBlueprint ? JSON.stringify(program.examBlueprint) : null,
              total_credits: program.totalCredits?.toString() ?? null,
              credit_system: program.creditSystem ?? null,
              language: program.language,
            })
            .onConflict((oc) =>
              oc.columns(['institution_id', 'slug', 'admission_mode']).doUpdateSet({
                name: program.name,
                kind: program.kind,
                objective: program.objective,
                exam_blueprint: program.examBlueprint
                  ? JSON.stringify(program.examBlueprint)
                  : null,
                total_credits: program.totalCredits?.toString() ?? null,
                credit_system: program.creditSystem ?? null,
                updated_at: new Date(),
              }),
            )
            .returning('id')
            .executeTakeFirstOrThrow();
          programCount++;

          for (const date of program.examDates) {
            await trx
              .insertInto('program_exam_dates')
              .values({ program_id: programRow.id, exam_date: date as unknown as Date })
              .onConflict((oc) => oc.doNothing())
              .execute();
          }

          for (const cutoff of program.historicalCutoffs) {
            await trx
              .insertInto('program_cutoffs')
              .values({
                program_id: programRow.id,
                year: cutoff.year,
                period: cutoff.period,
                cutoff: cutoff.cutoff.toString(),
                admitted: cutoff.admitted ?? null,
                applicants: cutoff.applicants ?? null,
              })
              .onConflict((oc) =>
                oc.columns(['program_id', 'year', 'period']).doUpdateSet({
                  cutoff: cutoff.cutoff.toString(),
                  admitted: cutoff.admitted ?? null,
                }),
              )
              .execute();
          }

          for (const pc of program.concepts) {
            const conceptId = conceptIdBySlug.get(pc.slug);
            if (!conceptId) continue;
            await trx
              .insertInto('program_concepts')
              .values({
                program_id: programRow.id,
                concept_id: conceptId,
                subject: pc.subject,
                topic: pc.topic ?? null,
                exam_frequency: pc.examFrequency,
                expected_points: pc.expectedPoints,
                order_index: pc.orderIndex ?? null,
              })
              .onConflict((oc) =>
                oc.columns(['program_id', 'concept_id']).doUpdateSet({
                  subject: pc.subject,
                  topic: pc.topic ?? null,
                  // Only overwrite learned values when they are still seeds.
                  // A calibration job's output must survive a re-import.
                  ...(pc.seeded
                    ? { exam_frequency: pc.examFrequency, expected_points: pc.expectedPoints }
                    : {}),
                }),
              )
              .execute();
          }

          // ── Credit units and learning outcomes ──
          const unitIdByCode = new Map<string, string>();
          for (const unit of program.units) {
            const unitRow = await trx
              .insertInto('credit_units')
              .values({
                program_id: programRow.id,
                code: unit.code,
                title: unit.title,
                credits: unit.credits.toString(),
                year: unit.year,
                term: unit.term ?? null,
                description: unit.description ?? null,
              })
              .onConflict((oc) =>
                oc.columns(['program_id', 'code']).doUpdateSet({
                  title: unit.title,
                  credits: unit.credits.toString(),
                  year: unit.year,
                }),
              )
              .returning('id')
              .executeTakeFirstOrThrow();
            unitIdByCode.set(unit.code, unitRow.id);
            unitCount++;

            for (const outcome of unit.outcomes) {
              const outcomeRow = await trx
                .insertInto('learning_outcomes')
                .values({
                  unit_id: unitRow.id,
                  code: outcome.code,
                  statement: outcome.statement,
                  delivery_mode: outcome.deliveryMode,
                  assessment: outcome.assessment,
                  rationale: outcome.rationale,
                  notional_hours: outcome.notionalHours.toString(),
                })
                .onConflict((oc) =>
                  oc.columns(['unit_id', 'code']).doUpdateSet({
                    statement: outcome.statement,
                    delivery_mode: outcome.deliveryMode,
                    assessment: outcome.assessment,
                    rationale: outcome.rationale,
                    notional_hours: outcome.notionalHours.toString(),
                  }),
                )
                .returning('id')
                .executeTakeFirstOrThrow();
              outcomeCount++;

              for (const conceptSlug of outcome.concepts) {
                const conceptId = conceptIdBySlug.get(conceptSlug);
                if (!conceptId) continue;
                await trx
                  .insertInto('outcome_concepts')
                  .values({ outcome_id: outcomeRow.id, concept_id: conceptId })
                  .onConflict((oc) => oc.doNothing())
                  .execute();
              }
            }
          }

          // Unit prerequisites, after all units exist.
          for (const unit of program.units) {
            const unitId = unitIdByCode.get(unit.code);
            if (!unitId) continue;
            for (const prereqCode of unit.prerequisiteUnits) {
              const prereqId = unitIdByCode.get(prereqCode);
              if (!prereqId) continue;
              await trx
                .insertInto('credit_unit_prerequisites')
                .values({ unit_id: unitId, prereq_unit_id: prereqId })
                .onConflict((oc) => oc.doNothing())
                .execute();
            }
          }
        }
      }

      console.log(`  programmes: ${programCount}`);
      console.log(`  credit units: ${unitCount}`);
      console.log(`  learning outcomes: ${outcomeCount}`);
    });

    console.log('\nimport complete');
  } finally {
    await db.destroy();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack : error);
  process.exit(1);
});
