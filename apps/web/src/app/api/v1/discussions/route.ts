import { createDiscussionRequest } from '@diveredu/contracts';
import { getDb } from '@diveredu/db';
import { handle, read, readPaging, requireUuidQuery } from '@/server/http';
import { createPost, readThread } from '@/server/services/discussion-service';

export const dynamic = 'force-dynamic';

/**
 * GET /api/v1/discussions?conceptId=…
 *
 * The thread for a concept, flattened depth-first with an explicit `depth` on
 * every post so the client can render nesting without reconstructing the tree.
 *
 * Attached to the CONCEPT rather than to a video, which is the one change that
 * makes a comment section worth having in structured education: the discussion
 * survives the content that prompted it, so the twentieth explanation of
 * integration by parts inherits six years of other people's confusion and its
 * resolution instead of starting from an empty box.
 */
export const GET = read(async (ctx) => {
  const conceptId = requireUuidQuery(ctx.query, 'conceptId');
  const { limit, offset } = readPaging(ctx.query, 200);

  const result = await readThread(getDb(), conceptId, limit, offset);

  return {
    conceptId,
    posts: result.posts.map((p) => ({
      id: p.id,
      parentId: p.parentId,
      authorHandle: p.authorHandle,
      authorDisplayName: p.authorDisplayName,
      kind: p.kind,
      body: p.body,
      upvotes: p.upvotes,
      downvotes: p.downvotes,
      // Measured, not voted: did readers of this post subsequently do better on
      // the concept? Null until there is enough data, and shown as null.
      helpfulness: p.helpfulness,
      depth: p.depth,
      createdAt: p.createdAt.toISOString(),
      editedAt: p.editedAt?.toISOString() ?? null,
    })),
    total: result.total,
  };
});

/** POST /api/v1/discussions — ask, answer, correct, or add an insight. */
export const POST = handle(createDiscussionRequest, async (body, ctx) => {
  const post = await createPost(getDb(), {
    userId: ctx.userId,
    conceptId: body.conceptId,
    parentId: body.parentId,
    explanationId: body.explanationId,
    itemId: body.itemId,
    kind: body.kind,
    body: body.body,
  });

  return {
    id: post.id,
    parentId: post.parentId,
    authorHandle: post.authorHandle,
    authorDisplayName: post.authorDisplayName,
    kind: post.kind,
    body: post.body,
    upvotes: post.upvotes,
    downvotes: post.downvotes,
    helpfulness: post.helpfulness,
    depth: post.depth,
    createdAt: post.createdAt.toISOString(),
    editedAt: null,
  };
});
