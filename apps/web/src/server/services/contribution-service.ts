/**
 * The creation economy's write path.
 *
 * Anyone can contribute, in any of eleven formats, and nothing they contribute
 * carries evidential weight until the response data says it should. That second
 * clause is what makes the first one safe. A platform that lets anyone author
 * and then trusts what they authored is a platform whose credential means
 * nothing; a platform that gates authorship behind credentials never
 * accumulates enough content to be worth using.
 *
 * So: open the door completely, and put the gate after the door.
 *
 * Three things happen here that are easy to leave out and expensive to add back:
 *
 *   1. Element interactivity is INFERRED from graph structure, never taken from
 *      the author. Authors systematically underestimate how much a learner must
 *      hold in mind at once for material the author already knows — the curse of
 *      knowledge is not a bias people can introspect their way out of.
 *
 *   2. Generated content enters quarantined, and the database refuses to store
 *      it otherwise. The check constraint exists because domain-layer discipline
 *      protects the paths we remembered to route through it.
 *
 *   3. Worked examples are stored as steps with justifications, not as prose.
 *      Backward fading needs to hide "the last two steps", and there is no way
 *      to do that to a paragraph.
 */

import { randomUUID } from 'node:crypto';
import { inferElementInteractivity } from '@diveredu/domain/pedagogy';
import type { UUID } from '@diveredu/domain';
import { sql, type Db } from '@diveredu/db';
import { ServiceError } from '../http.js';

export class ContributionError extends ServiceError {}

/**
 * Kinds a contributor may not self-declare as trusted.
 *
 * `official_source` asserts that the content came from an accredited body, and
 * that assertion is worth money — it is what lets an item count toward a
 * proctored credential. It is settable only by staff, verified out of band.
 */
const SELF_DECLARABLE_PROVENANCE = new Set([
  'human_authored',
  'ai_generated',
  'ai_assisted_human_reviewed',
]);

export interface ContributionInput {
  readonly userId: UUID;
  readonly conceptId: UUID;
  readonly contentKind: string;
  readonly title: string;
  readonly body: string | null;
  readonly mediaUrl: string | null;
  readonly durationSec: number | null;
  readonly language: string;
  readonly styleTags: readonly string[];
  readonly steps: readonly { statement: string; justification: string }[];
  readonly scaffoldLevels: readonly string[];
  readonly parentExplanationId: UUID | null;
  readonly provenance: string;
  readonly generatorRef: string | null;
  readonly now?: Date;
}

export interface ContributionResult {
  readonly explanationId: UUID;
  readonly conceptId: UUID;
  readonly contentKind: string;
  readonly status: string;
  readonly quarantine: string;
  readonly elementInteractivity: number | null;
  readonly pathToPublication: string;
  readonly createdAt: Date;
}

export async function createContribution(
  db: Db,
  input: ContributionInput,
): Promise<ContributionResult> {
  const now = input.now ?? new Date();

  const author = await db
    .selectFrom('users')
    .select(['id', 'role'])
    .where('id', '=', input.userId)
    .executeTakeFirst();

  if (!author) throw new ContributionError('not_found', 'author not found');

  if (!SELF_DECLARABLE_PROVENANCE.has(input.provenance) && author.role !== 'staff') {
    throw new ContributionError(
      'forbidden',
      `provenance '${input.provenance}' asserts an accredited origin and is verified out of ` +
        'band. Contribute it as human_authored and request verification.',
    );
  }

  const concept = await db
    .selectFrom('concepts')
    .select(['id', 'median_time_to_mastery_min', 'status'])
    .where('id', '=', input.conceptId)
    .executeTakeFirst();

  if (!concept) throw new ContributionError('not_found', `concept ${input.conceptId} not found`);

  if (input.parentExplanationId) {
    const parent = await db
      .selectFrom('explanations')
      .select(['id', 'concept_id'])
      .where('id', '=', input.parentExplanationId)
      .executeTakeFirst();

    if (!parent) {
      throw new ContributionError('not_found', 'parent explanation not found');
    }
    // A variant of an explanation of a DIFFERENT concept is almost always a
    // copy-paste mistake, and it silently corrupts the causal comparison: the
    // value-added estimate contrasts explanations of the same concept, so a
    // mismatched parent puts two unrelated things in the same randomisation.
    if (parent.concept_id !== input.conceptId) {
      throw new ContributionError(
        'validation_failed',
        'parent explanation belongs to a different concept; a variant must explain the same idea',
      );
    }
  }

  const elementInteractivity = await computeElementInteractivity(db, input.conceptId, {
    medianTimeToMasteryMin: concept.median_time_to_mastery_min,
  });

  const quarantine = input.provenance === 'ai_generated' ? 'quarantined' : 'validated';

  // Human contributions enter review; generated ones do not, because a human
  // reviewer cannot keep up with a generator and pretending otherwise turns the
  // review queue into a rubber stamp. Generated content earns its way out of
  // quarantine statistically instead.
  const status = input.provenance === 'ai_generated' ? 'draft' : 'in_review';

  const explanationId = randomUUID();

  await db.transaction().execute(async (trx) => {
    await trx
      .insertInto('explanations')
      .values({
        id: explanationId,
        concept_id: input.conceptId,
        creator_id: input.userId,
        // `format` is the original coarse column the causal machinery keys on;
        // `content_kind` is the richer taxonomy. Both are written so that
        // pre-existing value-added queries keep working unchanged.
        format: coarseFormat(input.contentKind),
        content_kind: input.contentKind as never,
        title: input.title,
        body: input.body,
        media_url: input.mediaUrl,
        duration_sec: input.durationSec,
        style_tags: [...input.styleTags],
        language: input.language,
        status: status as never,
        element_interactivity: elementInteractivity,
        scaffold_levels: [...input.scaffoldLevels],
        parent_explanation_id: input.parentExplanationId,
        provenance: input.provenance as never,
        quarantine: quarantine as never,
        generator_ref: input.generatorRef,
        structured_body: null,
        created_at: now,
        updated_at: now,
      })
      .execute();

    if (input.steps.length > 0) {
      await trx
        .insertInto('worked_example_steps')
        .values(
          input.steps.map((step, index) => ({
            explanation_id: explanationId,
            step_index: index,
            statement: step.statement,
            justification: step.justification,
          })),
        )
        .execute();
    }

    if (input.generatorRef) {
      await trx
        .updateTable('generator_registry')
        .set({ items_generated: sql`items_generated + 1` })
        .where('generator_ref', '=', input.generatorRef)
        .execute();
    }
  });

  return {
    explanationId,
    conceptId: input.conceptId,
    contentKind: input.contentKind,
    status,
    quarantine,
    elementInteractivity,
    pathToPublication: describePathToPublication(input.provenance, status),
    createdAt: now,
  };
}

/**
 * Element interactivity for a concept, from its position in the graph.
 *
 * A concept with many prerequisites requires holding many prior elements
 * simultaneously, which is what element interactivity measures. Counting
 * incoming prerequisite edges is therefore not a proxy for the quantity — it is
 * close to a direct reading of it.
 */
async function computeElementInteractivity(
  db: Db,
  conceptId: UUID,
  concept: { medianTimeToMasteryMin: number | null },
): Promise<number> {
  const prereqRow = await db
    .selectFrom('concept_edges')
    .select(sql<number>`count(*)`.as('n'))
    .where('to_concept', '=', conceptId)
    .where('edge_type', '=', 'prerequisite')
    .executeTakeFirst();

  const timeRow = await db
    .selectFrom('items')
    .select(sql<number | null>`avg(mean_time_ms)`.as('mean_time_ms'))
    .where('concept_id', '=', conceptId)
    .where('status', '=', 'published')
    .executeTakeFirst();

  const raw = inferElementInteractivity({
    prerequisiteCount: Number(prereqRow?.n ?? 0),
    medianTimeToMasteryMin: concept.medianTimeToMasteryMin,
    meanItemTimeMs:
      timeRow?.mean_time_ms === null ? null : Number(timeRow?.mean_time_ms ?? 0) || null,
  });

  // The domain returns 1..10; the column stores 0..1 so it composes with the
  // other normalised signals without every caller remembering the scale.
  return Math.round(((raw - 1) / 9) * 1000) / 1000;
}

/**
 * Map the eleven-kind taxonomy onto the four-value `format` column.
 *
 * The coarse column predates the taxonomy and the causal machinery keys on it.
 * Widening that enum would mean rewriting every historical value-added estimate,
 * so instead the new kinds project onto the old ones and both columns are
 * written on every contribution.
 */
function coarseFormat(contentKind: string): string {
  switch (contentKind) {
    case 'video':
      return 'video';
    case 'audio':
      return 'audio';
    case 'diagram':
    case 'simulation':
    case 'interactive':
      return 'image';
    default:
      return 'text';
  }
}

function describePathToPublication(provenance: string, status: string): string {
  if (provenance === 'ai_generated') {
    return (
      'Generated content is quarantined. It will be shown to learners only as unscored practice ' +
      'until 120 responses have accumulated, and it publishes only if its discrimination, ' +
      'difficulty and point-biserial all clear the bar. Until then it moves nobody’s mastery.'
    );
  }
  if (status === 'in_review') {
    return (
      'Queued for curator review. Once approved it enters the item pool at full weight, and its ' +
      'causal effect on learners is measured from randomised assignment — which is what ' +
      'determines what you are paid, not views.'
    );
  }
  return 'Published.';
}

// ─────────────────────────────────────────────────────────────────────────────
// Reading contributions back
// ─────────────────────────────────────────────────────────────────────────────

export interface ContributionSummary {
  readonly explanationId: UUID;
  readonly conceptId: UUID;
  readonly conceptName: string;
  readonly contentKind: string;
  readonly title: string;
  readonly status: string;
  readonly quarantine: string;
  readonly impressions: number;
  readonly valueAdded: number | null;
  readonly valueAddedSe: number | null;
  readonly sampleSize: number;
  readonly createdAt: Date;
}

export async function listContributions(
  db: Db,
  userId: UUID,
  limit: number,
  offset: number,
): Promise<{ contributions: ContributionSummary[]; total: number }> {
  const rows = await db
    .selectFrom('explanations')
    .innerJoin('concepts', 'concepts.id', 'explanations.concept_id')
    .select([
      'explanations.id',
      'explanations.concept_id',
      'concepts.name as concept_name',
      'explanations.content_kind',
      'explanations.title',
      'explanations.status',
      'explanations.quarantine',
      'explanations.impressions',
      'explanations.value_added',
      'explanations.value_added_se',
      'explanations.va_sample_size',
      'explanations.created_at',
    ])
    .where('explanations.creator_id', '=', userId)
    .orderBy('explanations.created_at', 'desc')
    .limit(limit)
    .offset(offset)
    .execute();

  const totalRow = await db
    .selectFrom('explanations')
    .select(sql<number>`count(*)`.as('n'))
    .where('creator_id', '=', userId)
    .executeTakeFirst();

  return {
    contributions: rows.map((row) => ({
      explanationId: row.id,
      conceptId: row.concept_id,
      conceptName: row.concept_name,
      contentKind: row.content_kind,
      title: row.title,
      status: row.status,
      quarantine: row.quarantine,
      impressions: Number(row.impressions),
      valueAdded: row.value_added,
      valueAddedSe: row.value_added_se,
      sampleSize: row.va_sample_size,
      createdAt: row.created_at,
    })),
    total: Number(totalRow?.n ?? 0),
  };
}
