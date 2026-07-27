import { z } from 'zod';
import { uuidSchema, voteRequest } from '@diveredu/contracts';
import { getDb } from '@diveredu/db';
import { handle } from '@/server/http';
import { vote } from '@/server/services/discussion-service';

export const dynamic = 'force-dynamic';

const schema = voteRequest.extend({ postId: uuidSchema });
export type VoteBody = z.infer<typeof schema>;

/**
 * POST /api/v1/discussions/votes
 *
 * Votes order the thread. They do not decide it — measured helpfulness outranks
 * them wherever it exists, because votes measure whether a post is agreeable and
 * helpfulness measures whether readers went on to understand the concept. The
 * two diverge most sharply exactly where it matters most: a correction of a
 * popular misconception gets downvoted before it gets understood, which is why
 * corrections carry a ranking floor.
 */
export const POST = handle(schema, async (body, ctx) => {
  const result = await vote(getDb(), ctx.userId, body.postId, body.direction);

  return {
    postId: result.postId,
    upvotes: result.upvotes,
    downvotes: result.downvotes,
  };
});
