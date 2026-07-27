/**
 * "Teach me X" — where X may not exist yet.
 *
 * The flow, in order of preference:
 *
 *   1. ROUTE to something we already have. This is the default, and the bias
 *      toward it is deliberate. Generating a near-duplicate of an existing
 *      concept is actively harmful: the response data splits across two nodes,
 *      so BOTH stay under-calibrated forever, and the graph fragments in a way
 *      that is expensive to undo. The cheapest moment to prevent a duplicate is
 *      before it exists.
 *
 *   2. GENERATE, quarantined, and keep it. The next learner who asks the same
 *      thing gets it immediately, and every response they give pushes it toward
 *      validation. This is the compounding asset: the library grows from demand
 *      rather than from a content plan.
 *
 *   3. DECLINE, and record the request anyway. A query too vague to be a single
 *      concept still tells us what people want.
 *
 * All three paths write to `topic_requests`. The demand signal is the durable
 * value here and it is independent of whether we could satisfy any given
 * request — the log of what people asked for and did not get is the most
 * honest roadmap the platform has.
 */

import { randomUUID } from 'node:crypto';
import { resolveTopicRequest } from '@diveredu/domain/generation';
import type { UUID } from '@diveredu/domain';
import { sql, type Db } from '@diveredu/db';
import { ServiceError } from '../http.js';
import { getGenerator } from '../generation/generator.js';

export class TopicError extends ServiceError {}

/**
 * Requests per learner per hour.
 *
 * Generation is expensive and the failure mode of an unlimited endpoint is not
 * a large bill — it is a graph full of thousands of near-duplicate concepts,
 * each with six responses, none ever calibrated.
 */
const REQUESTS_PER_HOUR = 10;

export interface TopicRequestInput {
  readonly userId: UUID;
  readonly query: string;
  readonly programId: UUID | null;
  readonly language?: string;
  readonly now?: Date;
}

export interface TopicRequestResult {
  readonly requestId: UUID;
  readonly resolution: 'route_to_existing' | 'generate' | 'decline';
  readonly conceptId: UUID | null;
  readonly conceptSlug: string | null;
  readonly similarity: number | null;
  readonly createdConceptId: UUID | null;
  readonly generatedItemIds: readonly UUID[];
  readonly generationUnavailableReason: string | null;
  readonly quarantine: string | null;
  readonly rationale: string;
}

export async function requestTopic(db: Db, input: TopicRequestInput): Promise<TopicRequestResult> {
  const now = input.now ?? new Date();

  await enforceRateLimit(db, input.userId, now);

  const nearest = await findNearestConcepts(db, input.query);

  const resolution = resolveTopicRequest({
    rawQuery: input.query,
    nearestConcepts: nearest.map((c) => ({
      conceptId: c.id,
      slug: c.slug,
      similarity: c.similarity,
    })),
    requestedBy: input.userId,
  });

  const requestId = randomUUID();

  if (resolution.kind === 'decline') {
    await recordRequest(db, {
      id: requestId,
      userId: input.userId,
      query: input.query,
      resolution: 'decline',
      routedTo: null,
      created: null,
      similarity: nearest[0]?.similarity ?? null,
      now,
    });

    return {
      requestId,
      resolution: 'decline',
      conceptId: null,
      conceptSlug: null,
      similarity: null,
      createdConceptId: null,
      generatedItemIds: [],
      generationUnavailableReason: null,
      quarantine: null,
      rationale: resolution.reason,
    };
  }

  if (resolution.kind === 'route_to_existing') {
    const match = nearest.find((c) => c.id === resolution.conceptId);

    await recordRequest(db, {
      id: requestId,
      userId: input.userId,
      query: input.query,
      resolution: 'route_to_existing',
      routedTo: resolution.conceptId,
      created: null,
      similarity: resolution.similarity,
      now,
    });

    return {
      requestId,
      resolution: 'route_to_existing',
      conceptId: resolution.conceptId,
      conceptSlug: match?.slug ?? null,
      similarity: resolution.similarity,
      createdConceptId: null,
      generatedItemIds: [],
      generationUnavailableReason: null,
      quarantine: null,
      rationale: resolution.rationale,
    };
  }

  // ── Generate ───────────────────────────────────────────────────────────────

  const outcome = await getGenerator().generate({
    query: input.query,
    language: input.language ?? 'es',
    nearbyConceptNames: nearest.slice(0, 5).map((c) => c.name),
  });

  if (!outcome.ok) {
    // The request is still recorded. A generation failure is our problem, not a
    // reason to lose the demand signal — and the resolution stays 'generate'
    // because that IS what we decided; only the execution failed.
    await recordRequest(db, {
      id: requestId,
      userId: input.userId,
      query: input.query,
      resolution: 'generate',
      routedTo: null,
      created: null,
      similarity: nearest[0]?.similarity ?? null,
      now,
    });

    return {
      requestId,
      resolution: 'generate',
      conceptId: null,
      conceptSlug: null,
      similarity: null,
      createdConceptId: null,
      generatedItemIds: [],
      generationUnavailableReason: outcome.reason,
      quarantine: null,
      rationale: resolution.rationale,
    };
  }

  const conceptId = randomUUID();
  const slug = await uniqueSlug(db, outcome.concept.name);
  const itemIds = outcome.concept.items.map(() => randomUUID());

  await db.transaction().execute(async (trx) => {
    await trx
      .insertInto('concepts')
      .values({
        id: conceptId,
        slug,
        name: outcome.concept.name,
        summary: outcome.concept.summary,
        domain: outcome.concept.domain,
        // Difficulty is not asserted at creation. It will be measured from
        // responses; a generated guess would be indistinguishable from a
        // calibrated value downstream and would quietly corrupt selection.
        difficulty_est: null,
        median_time_to_mastery_min: null,
        safety_critical: false,
        // 'draft' rather than 'active': a generated concept is not part of any
        // curriculum's scope until a curator maps it. Learners reach it through
        // their own request, and only through that.
        status: 'draft',
        created_at: now,
        updated_at: now,
      })
      .execute();

    await trx
      .insertInto('items')
      .values(
        outcome.concept.items.map((item, i) => ({
          id: itemIds[i] as string,
          concept_id: conceptId,
          author_id: null,
          source: 'ai_generated' as const,
          source_ref: outcome.generatorRef,
          stem: item.stem,
          stem_media_url: null,
          options: JSON.stringify(
            item.options.map((o) => ({ key: o.key, text: o.text, media: null })),
          ) as never,
          correct_option: item.correctOption,
          rationale: item.rationale,
          distractor_notes: JSON.stringify(item.distractorNotes) as never,
          hint_ladder: JSON.stringify(item.hintLadder) as never,
          // ⚠️ Quarantined, and the database has a CHECK constraint that refuses
          // any other combination for ai_generated. Belt and braces, because the
          // consequence of getting this wrong is a credential resting on
          // unvalidated machine output.
          provenance: 'ai_generated' as const,
          quarantine: 'quarantined' as const,
          probation_responses: 0,
          generator_ref: outcome.generatorRef,
          generated_for_user: input.userId,
          status: 'published' as const,
          created_at: now,
          updated_at: now,
        })),
      )
      .execute();

    await trx
      .insertInto('generator_registry')
      .values({
        generator_ref: outcome.generatorRef,
        model_id: outcome.generatorRef.split('@')[0] ?? outcome.generatorRef,
        prompt_version: outcome.generatorRef.split('@')[1] ?? 'unknown',
        items_generated: itemIds.length,
        created_at: now,
      })
      .onConflict((oc) =>
        oc.column('generator_ref').doUpdateSet({
          items_generated: sql`generator_registry.items_generated + ${itemIds.length}`,
        }),
      )
      .execute();

    if (input.programId) {
      // Attach to the learner's program so the concept enters their scope
      // immediately. Expected points is zero: this concept is not on any exam
      // blueprint, so it must not displace blueprint-weighted material in
      // selection. It is reachable, not prioritised.
      await trx
        .insertInto('program_concepts')
        .values({
          program_id: input.programId,
          concept_id: conceptId,
          subject: outcome.concept.domain,
          topic: outcome.concept.name,
          exam_frequency: 0,
          expected_points: 0,
        })
        .onConflict((oc) => oc.doNothing())
        .execute();
    }

    await trx
      .insertInto('topic_requests')
      .values({
        id: requestId,
        user_id: input.userId,
        raw_query: input.query,
        resolution: 'generate',
        routed_to_concept: null,
        created_concept: conceptId,
        similarity: nearest[0]?.similarity ?? null,
        created_at: now,
      })
      .execute();
  });

  return {
    requestId,
    resolution: 'generate',
    conceptId,
    conceptSlug: slug,
    similarity: nearest[0]?.similarity ?? null,
    createdConceptId: conceptId,
    generatedItemIds: itemIds,
    generationUnavailableReason: null,
    quarantine: 'quarantined',
    rationale:
      `${resolution.rationale} These ${itemIds.length} items are quarantined: you can practise ` +
      'on them now, and they will not move your mastery estimate or count toward any credential ' +
      'until 120 responses have shown they discriminate properly.',
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Similarity
// ─────────────────────────────────────────────────────────────────────────────

interface NearestConcept {
  readonly id: UUID;
  readonly slug: string;
  readonly name: string;
  readonly similarity: number;
}

/**
 * Nearest existing concepts, by trigram similarity on name and slug.
 *
 * Lexical rather than semantic, and that is a known limitation rather than an
 * oversight: `pg_trgm` will not match "heart attack" to "myocardial
 * infarction". The embedding column exists on `concepts` for exactly this, and
 * once it is populated this function is the single place that changes. Until
 * then, under-matching is the safe direction of error — it produces a duplicate
 * concept, which is recoverable, rather than routing a learner to the wrong
 * topic, which looks like the product being broken.
 */
async function findNearestConcepts(db: Db, query: string): Promise<NearestConcept[]> {
  const rows = await db
    .selectFrom('concepts')
    .select([
      'id',
      'slug',
      'name',
      sql<number>`GREATEST(similarity(name, ${query}), similarity(slug, ${query}))`.as(
        'similarity',
      ),
    ])
    .where('status', '!=', 'retired')
    .where(sql<boolean>`GREATEST(similarity(name, ${query}), similarity(slug, ${query})) > 0.2`)
    .orderBy('similarity', 'desc')
    .limit(5)
    .execute();

  return rows.map((row) => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    similarity: Number(row.similarity),
  }));
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

async function enforceRateLimit(db: Db, userId: UUID, now: Date): Promise<void> {
  const since = new Date(now.getTime() - 3600_000);

  const row = await db
    .selectFrom('topic_requests')
    .select(sql<number>`count(*)`.as('n'))
    .where('user_id', '=', userId)
    .where('created_at', '>=', since)
    .executeTakeFirst();

  if (Number(row?.n ?? 0) >= REQUESTS_PER_HOUR) {
    throw new TopicError(
      'rate_limited',
      `${REQUESTS_PER_HOUR} topic requests per hour. Generated concepts need responses before ` +
        'they are worth anything, so the limit is there to keep the graph from filling with ' +
        'material nobody has answered.',
    );
  }
}

async function recordRequest(
  db: Db,
  params: {
    id: UUID;
    userId: UUID;
    query: string;
    resolution: string;
    routedTo: UUID | null;
    created: UUID | null;
    similarity: number | null;
    now: Date;
  },
): Promise<void> {
  await db
    .insertInto('topic_requests')
    .values({
      id: params.id,
      user_id: params.userId,
      raw_query: params.query,
      resolution: params.resolution,
      routed_to_concept: params.routedTo,
      created_concept: params.created,
      similarity: params.similarity,
      created_at: params.now,
    })
    .execute();
}

async function uniqueSlug(db: Db, name: string): Promise<string> {
  const base =
    name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'concepto';

  const existing = await db
    .selectFrom('concepts')
    .select('slug')
    .where('slug', 'like', `${base}%`)
    .execute();

  if (!existing.some((row) => row.slug === base)) return base;

  const taken = new Set(existing.map((row) => row.slug));
  for (let i = 2; i < 1000; i++) {
    const candidate = `${base}-${i}`;
    if (!taken.has(candidate)) return candidate;
  }

  // A thousand concepts whose names normalise identically is not a naming
  // collision, it is a bug or an attack. Fall back to something guaranteed
  // unique rather than looping forever.
  return `${base}-${randomUUID().slice(0, 8)}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Demand signal
// ─────────────────────────────────────────────────────────────────────────────

export interface DemandRow {
  readonly query: string;
  readonly requestCount: number;
  readonly satisfiedCount: number;
  readonly lastRequestedAt: Date;
}

/**
 * What learners asked for, ranked by how often and how badly.
 *
 * This is the roadmap. Not a survey, not a guess about what the market wants —
 * a log of what people typed into the box when they wanted to learn something.
 */
export async function topDemand(db: Db, sinceDays: number, limit: number): Promise<DemandRow[]> {
  const since = new Date(Date.now() - sinceDays * 86_400_000);

  const rows = await db
    .selectFrom('topic_requests')
    .select([
      sql<string>`lower(trim(raw_query))`.as('query'),
      sql<number>`count(*)`.as('request_count'),
      sql<number>`count(*) FILTER (WHERE resolution <> 'decline' AND (routed_to_concept IS NOT NULL OR created_concept IS NOT NULL))`.as(
        'satisfied_count',
      ),
      sql<Date>`max(created_at)`.as('last_requested_at'),
    ])
    .where('created_at', '>=', since)
    .groupBy(sql`lower(trim(raw_query))`)
    .orderBy(sql`count(*)`, 'desc')
    .limit(limit)
    .execute();

  return rows.map((row) => ({
    query: row.query,
    requestCount: Number(row.request_count),
    satisfiedCount: Number(row.satisfied_count),
    lastRequestedAt: new Date(row.last_requested_at),
  }));
}
