/**
 * Curriculum authoring format.
 *
 * A curriculum is a YAML file. Adding a university, a school grade or a degree
 * means writing one of these, not writing code, and the target is under an hour
 * of work for a new admission exam.
 *
 * The format is deliberately uniform across three very different things:
 *
 *   ADMISSION EXAM   UNSAAC Group A. Has a blueprint, a date, a cutoff.
 *   SCHOOL GRADE     3rd year of Peruvian secondary. No terminal exam; the
 *                    "assessment" is next year's coursework.
 *   DEGREE           Medicine. Credit-bearing units, learning outcomes, and a
 *                    delivery-mode classification per outcome.
 *
 * They share one format because the engine genuinely treats them identically.
 * Only `objective` and the presence of a blueprint or unit list differ. That
 * uniformity is the scaling claim made concrete: the machinery that answers
 * "does this student know quadratic equations?" is the same machinery that
 * answers "does this student know renal pharmacology?".
 */

import { z } from 'zod';

const slug = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'must be lowercase kebab-case');

export const conceptRefSchema = z.object({
  slug,
  name: z.string().min(1),
  domain: z.string().min(1),
  summary: z.string().optional(),
  /** Concept slugs that must be mastered first. */
  prerequisites: z.array(slug).default([]),
  /** Related but non-blocking. Used for "you might also want" navigation. */
  related: z.array(slug).default([]),
  /**
   * Knowledge where forgetting is dangerous rather than inconvenient.
   * The scheduler refuses to let these decay whatever their exam weight.
   */
  safetyCritical: z.boolean().default(false),
});
export type ConceptRef = z.infer<typeof conceptRefSchema>;

export const examSectionSchema = z.object({
  subject: z.string().min(1),
  items: z.number().int().positive(),
  conceptTags: z.array(z.string()).default([]),
});

export const examBlueprintSchema = z.object({
  totalItems: z.number().int().positive(),
  durationMin: z.number().int().positive(),
  optionsPerItem: z.number().int().min(2).max(10),
  scoring: z.object({
    correct: z.number(),
    /** Negative marking. UNSAAC deducts 1.125 per wrong answer. */
    wrong: z.number(),
    blank: z.number().default(0),
  }),
  sections: z.array(examSectionSchema).min(1),
});

export const deliveryModeSchema = z.enum([
  'remote_async',
  'remote_sync',
  'remote_simulated',
  'in_person_facility',
  'in_person_clinical',
]);

export const assessmentRequirementSchema = z.enum([
  'practice_sufficient',
  'proctored_required',
  'in_person_practical',
  'supervisor_attestation',
]);

export const learningOutcomeSchema = z.object({
  code: z.string().min(1),
  statement: z.string().min(10),
  deliveryMode: deliveryModeSchema,
  assessment: assessmentRequirementSchema,
  /**
   * Mandatory. This field is the difference between a defensible regulatory
   * position and a marketing claim, and it is the first thing an external
   * reviewer reads. Twenty characters is a floor, not a target.
   */
  rationale: z.string().min(20),
  concepts: z.array(slug).default([]),
  notionalHours: z.number().positive(),
});

export const creditUnitSchema = z.object({
  code: z.string().min(1),
  title: z.string().min(1),
  credits: z.number().nonnegative(),
  year: z.number().int().positive(),
  term: z.string().optional(),
  description: z.string().optional(),
  prerequisiteUnits: z.array(z.string()).default([]),
  outcomes: z.array(learningOutcomeSchema).min(1),
});

/** How a concept figures in one program. */
export const programConceptSchema = z.object({
  slug,
  subject: z.string().min(1),
  topic: z.string().optional(),
  /**
   * LEARNED from historical exams wherever we have them. A value authored here
   * is a SEED, replaced by the calibration job as soon as real data exists.
   * The `seeded` flag makes that visible rather than letting a guess ossify
   * into an apparent measurement.
   */
  examFrequency: z.number().nonnegative().default(0),
  expectedPoints: z.number().nonnegative().default(0),
  seeded: z.boolean().default(true),
  orderIndex: z.number().int().optional(),
});

export const programSchema = z.object({
  slug,
  name: z.string().min(1),
  kind: z.enum(['admission_exam', 'school_grade', 'degree', 'certification', 'course']),
  admissionMode: z.string().optional(),
  objective: z.enum(['exam_peak', 'durable', 'progression']),
  language: z.string().default('es'),

  examBlueprint: examBlueprintSchema.optional(),
  examDates: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).default([]),
  historicalCutoffs: z
    .array(
      z.object({
        year: z.number().int(),
        period: z.string(),
        cutoff: z.number(),
        admitted: z.number().int().optional(),
        applicants: z.number().int().optional(),
      }),
    )
    .default([]),

  totalCredits: z.number().nonnegative().optional(),
  creditSystem: z.enum(['ects', 'us_credit_hour', 'peru_credito', 'other']).optional(),
  units: z.array(creditUnitSchema).default([]),

  concepts: z.array(programConceptSchema).default([]),
});
export type ProgramSpec = z.infer<typeof programSchema>;

export const institutionSchema = z.object({
  slug,
  name: z.string().min(1),
  kind: z.enum(['university', 'school', 'academy', 'company', 'ministry', 'certifier']),
  country: z.string().regex(/^[A-Z]{2}$/, 'ISO-3166 alpha-2'),
  region: z.string().optional(),
  websiteUrl: z.string().url().optional(),
});

export const curriculumFileSchema = z
  .object({
    /** Format version, so old files keep parsing when the schema evolves. */
    version: z.literal(1),
    institution: institutionSchema,
    /** Concepts this file introduces. Others may reference them by slug. */
    conceptGraph: z.array(conceptRefSchema).default([]),
    programs: z.array(programSchema).min(1),
  })
  .superRefine((file, ctx) => {
    // An admission exam without a blueprint cannot be simulated, so its whole
    // value proposition — the predicted score — is unavailable.
    for (const program of file.programs) {
      if (program.kind === 'admission_exam' && !program.examBlueprint) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['programs'],
          message: `program '${program.slug}' is an admission_exam but declares no examBlueprint`,
        });
      }

      if (program.examBlueprint) {
        const declared = program.examBlueprint.totalItems;
        const summed = program.examBlueprint.sections.reduce((a, s) => a + s.items, 0);
        if (declared !== summed) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['programs'],
            message:
              `program '${program.slug}': blueprint totalItems is ${declared} but its ` +
              `sections sum to ${summed}. A mismatch silently corrupts every score prediction.`,
          });
        }
      }

      if (program.units.length > 0 && program.totalCredits !== undefined) {
        const summed = program.units.reduce((a, u) => a + u.credits, 0);
        // Allow a small tolerance: real programmes carry elective allowances.
        if (Math.abs(summed - program.totalCredits) > program.totalCredits * 0.25) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['programs'],
            message:
              `program '${program.slug}': declared totalCredits ${program.totalCredits} but ` +
              `units sum to ${summed}, a difference too large to be elective allowance.`,
          });
        }
      }
    }
  });

export type CurriculumFile = z.infer<typeof curriculumFileSchema>;
