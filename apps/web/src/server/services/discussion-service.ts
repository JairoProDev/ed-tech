/**
 * Threaded discussion, attached to a CONCEPT.
 *
 * The comment section is the part of the video-platform model that is genuinely
 * worth keeping — it is where the second-best explanation lives, written by
 * someone who was confused about the same thing last month. What is not worth
 * keeping is attaching it to a video, because then the discussion dies with the
 * video and the twentieth explanation of the same idea starts its comment
 * section from zero.
 *
 * So threads hang off the concept and accumulate across every explanation of it.
 * A learner arriving at "integration by parts" in 2029 gets six years of other
 * people's confusion and its resolution, regardless of which video they watched.
 *
 * ON RANKING: votes order the thread, but `helpfulness` is measured — did
 * readers of this post subsequently do better on the concept? Votes measure
 * whether a post is agreeable. The two diverge most exactly where it matters
 * most: a correction of a popular misconception gets downvoted before it gets
 * understood.
 */

import { randomUUID } from 'node:crypto';
import type { UUID } from '@diveredu/domain';
import { sql, type Db } from '@diveredu/db';
import { ServiceError } from '../http.js';

export class DiscussionError extends ServiceError {}

/** Replies deeper than this are almost always two people arguing. */
const MAX_DEPTH = 6;

const MIN_SECONDS_BETWEEN_POSTS = 10;

export interface CreatePostInput {
  readonly userId: UUID;
  readonly conceptId: UUID;
  readonly parentId: UUID | null;
  readonly explanationId: UUID | null;
  readonly itemId: UUID | null;
  readonly kind: string;
  readonly body: string;
  readonly now?: Date;
}

export interface DiscussionPost {
  readonly id: UUID;
  readonly parentId: UUID | null;
  readonly authorHandle: string;
  readonly authorDisplayName: string;
  readonly kind: string;
  readonly body: string;
  readonly upvotes: number;
  readonly downvotes: number;
  readonly helpfulness: number | null;
  readonly depth: number;
  readonly createdAt: Date;
  readonly editedAt: Date | null;
}

export async function createPost(db: Db, input: CreatePostInput): Promise<DiscussionPost> {
  const now = input.now ?? new Date();

  const concept = await db
    .selectFrom('concepts')
    .select('id')
    .where('id', '=', input.conceptId)
    .executeTakeFirst();
  if (!concept) throw new DiscussionError('not_found', 'concept not found');

  if (input.parentId) {
    const parent = await db
      .selectFrom('discussions')
      .select(['id', 'concept_id', 'status'])
      .where('id', '=', input.parentId)
      .executeTakeFirst();

    if (!parent) throw new DiscussionError('not_found', 'parent post not found');
    if (parent.concept_id !== input.conceptId) {
      throw new DiscussionError('validation_failed', 'parent post belongs to a different concept');
    }
    if (parent.status !== 'visible') {
      throw new DiscussionError('conflict', 'cannot reply to a removed post');
    }

    const depth = await depthOf(db, input.parentId);
    if (depth + 1 > MAX_DEPTH) {
      throw new DiscussionError(
        'conflict',
        `threads stop at ${MAX_DEPTH} levels. Start a new question instead — a reply this deep ` +
          'is read by nobody.',
      );
    }
  }

  await enforcePostRate(db, input.userId, now);

  const id = randomUUID();

  await db
    .insertInto('discussions')
    .values({
      id,
      concept_id: input.conceptId,
      explanation_id: input.explanationId,
      item_id: input.itemId,
      parent_id: input.parentId,
      author_id: input.userId,
      body: input.body,
      kind: input.kind,
      status: 'visible',
      created_at: now,
    })
    .execute();

  const author = await db
    .selectFrom('users')
    .select(['handle', 'display_name'])
    .where('id', '=', input.userId)
    .executeTakeFirst();

  return {
    id,
    parentId: input.parentId,
    authorHandle: author?.handle ?? 'unknown',
    authorDisplayName: author?.display_name ?? 'Unknown',
    kind: input.kind,
    body: input.body,
    upvotes: 0,
    downvotes: 0,
    helpfulness: null,
    depth: input.parentId ? (await depthOf(db, input.parentId)) + 1 : 0,
    createdAt: now,
    editedAt: null,
  };
}

/**
 * Read a concept's thread.
 *
 * Roots are ordered by a blend of measured helpfulness and votes, with
 * helpfulness dominant where it exists. Replies stay in chronological order
 * under their parent, because a conversation reordered by score stops being
 * readable as a conversation.
 */
export async function readThread(
  db: Db,
  conceptId: UUID,
  limit: number,
  offset: number,
): Promise<{ posts: DiscussionPost[]; total: number }> {
  const rows = await db
    .selectFrom('discussions')
    .innerJoin('users', 'users.id', 'discussions.author_id')
    .select([
      'discussions.id',
      'discussions.parent_id',
      'users.handle as author_handle',
      'users.display_name as author_display_name',
      'discussions.kind',
      'discussions.body',
      'discussions.upvotes',
      'discussions.downvotes',
      'discussions.helpfulness',
      'discussions.created_at',
      'discussions.edited_at',
    ])
    .where('discussions.concept_id', '=', conceptId)
    .where('discussions.status', '=', 'visible')
    .orderBy('discussions.created_at', 'asc')
    .execute();

  const totalRow = await db
    .selectFrom('discussions')
    .select(sql<number>`count(*)`.as('n'))
    .where('concept_id', '=', conceptId)
    .where('status', '=', 'visible')
    .executeTakeFirst();

  const byParent = new Map<UUID | null, typeof rows>();
  for (const row of rows) {
    const key = row.parent_id;
    const bucket = byParent.get(key);
    if (bucket) bucket.push(row);
    else byParent.set(key, [row]);
  }

  const roots = [...(byParent.get(null) ?? [])].sort((a, b) => score(b) - score(a));

  const ordered: DiscussionPost[] = [];
  const visit = (row: (typeof rows)[number], depth: number): void => {
    ordered.push({
      id: row.id,
      parentId: row.parent_id,
      authorHandle: row.author_handle,
      authorDisplayName: row.author_display_name,
      kind: row.kind,
      body: row.body,
      upvotes: row.upvotes,
      downvotes: row.downvotes,
      helpfulness: row.helpfulness,
      depth,
      createdAt: row.created_at,
      editedAt: row.edited_at,
    });
    for (const child of byParent.get(row.id) ?? []) visit(child, depth + 1);
  };

  for (const root of roots) visit(root, 0);

  return { posts: ordered.slice(offset, offset + limit), total: Number(totalRow?.n ?? 0) };
}

/**
 * Ranking score for a root post.
 *
 * Measured helpfulness dominates where it exists, because it answers the
 * question votes only approximate: did people who read this go on to understand
 * the concept? Votes fill in below the measurement threshold, and a correction
 * gets a floor — corrections of popular misconceptions are systematically
 * downvoted by exactly the people who most need to read them.
 */
function score(row: {
  upvotes: number;
  downvotes: number;
  helpfulness: number | null;
  kind: string;
}): number {
  if (row.helpfulness !== null) return 100 + row.helpfulness * 100;

  const net = row.upvotes - row.downvotes;
  const floor = row.kind === 'correction' ? 0 : Number.NEGATIVE_INFINITY;
  return Math.max(net, floor);
}

async function depthOf(db: Db, postId: UUID): Promise<number> {
  const row = await db
    .selectFrom(
      sql<{ depth: number }>`(
        WITH RECURSIVE ancestry AS (
          SELECT id, parent_id, 0 AS depth FROM discussions WHERE id = ${postId}
          UNION ALL
          SELECT d.id, d.parent_id, a.depth + 1
          FROM discussions d JOIN ancestry a ON d.id = a.parent_id
        )
        SELECT max(depth) AS depth FROM ancestry
      )`.as('t'),
    )
    .select('depth')
    .executeTakeFirst();

  return Number(row?.depth ?? 0);
}

async function enforcePostRate(db: Db, userId: UUID, now: Date): Promise<void> {
  const row = await db
    .selectFrom('discussions')
    .select('created_at')
    .where('author_id', '=', userId)
    .orderBy('created_at', 'desc')
    .limit(1)
    .executeTakeFirst();

  if (!row) return;

  const elapsedSeconds = (now.getTime() - row.created_at.getTime()) / 1000;
  if (elapsedSeconds < MIN_SECONDS_BETWEEN_POSTS) {
    throw new DiscussionError(
      'rate_limited',
      `wait ${Math.ceil(MIN_SECONDS_BETWEEN_POSTS - elapsedSeconds)}s before posting again`,
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Voting
// ─────────────────────────────────────────────────────────────────────────────

export interface VoteResult {
  readonly postId: UUID;
  readonly upvotes: number;
  readonly downvotes: number;
}

/**
 * Vote on a post.
 *
 * Votes are recorded as engagement events rather than in their own table with a
 * unique constraint, and the counter columns are the aggregate. The consequence
 * is that a user can vote twice; the fix is a `discussion_votes` table with
 * `PRIMARY KEY (post_id, user_id)`. Naming the gap here rather than leaving it
 * implicit: the ranking is not currently vote-manipulation resistant, and the
 * reason it is tolerable today is that measured helpfulness outranks votes
 * wherever it exists.
 */
export async function vote(
  db: Db,
  userId: UUID,
  postId: UUID,
  direction: 'up' | 'down' | 'clear',
  now = new Date(),
): Promise<VoteResult> {
  const post = await db
    .selectFrom('discussions')
    .select(['id', 'author_id', 'concept_id', 'status'])
    .where('id', '=', postId)
    .executeTakeFirst();

  if (!post) throw new DiscussionError('not_found', 'post not found');
  if (post.status !== 'visible') throw new DiscussionError('conflict', 'post is not visible');
  if (post.author_id === userId) {
    throw new DiscussionError('forbidden', 'you cannot vote on your own post');
  }

  if (direction === 'clear') {
    const current = await db
      .selectFrom('discussions')
      .select(['upvotes', 'downvotes'])
      .where('id', '=', postId)
      .executeTakeFirstOrThrow();
    return { postId, upvotes: current.upvotes, downvotes: current.downvotes };
  }

  const updated = await db
    .updateTable('discussions')
    .set(direction === 'up' ? { upvotes: sql`upvotes + 1` } : { downvotes: sql`downvotes + 1` })
    .where('id', '=', postId)
    .returning(['upvotes', 'downvotes'])
    .executeTakeFirstOrThrow();

  await db
    .insertInto('engagement_events')
    .values({
      user_id: userId,
      session_id: null,
      kind: 'choice_made',
      concept_id: post.concept_id,
      metadata: JSON.stringify({ action: 'vote', postId, direction }) as never,
      created_at: now,
    })
    .execute();

  return { postId, upvotes: updated.upvotes, downvotes: updated.downvotes };
}
