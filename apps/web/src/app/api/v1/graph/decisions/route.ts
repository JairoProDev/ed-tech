import { uuidSchema, graphDecisionRequest } from '@diveredu/contracts';
import { getDb } from '@diveredu/db';
import { handle } from '@/server/http';
import { decideProposal } from '@/server/services/graph-service';

export const dynamic = 'force-dynamic';

const schema = graphDecisionRequest.extend({ proposalId: uuidSchema });

/**
 * POST /api/v1/graph/decisions
 *
 * Approve, reject, or revert a proposed change to the concept graph. Curator
 * role required, and the actor's id is written to the row — the graph is shared
 * by every curriculum on the platform, so an unattributed edit is an unbounded
 * blast radius with nobody to ask about it.
 *
 * Approval endorses a DIRECTION, not a magnitude: an approved strength change
 * still moves at most a quarter of the way to its proposed value in one step. No
 * amount of human confidence makes a single batch of evidence more informative
 * than it is.
 *
 * Reverts require a reason, because the proposal row is the only record of why
 * the graph changed back.
 */
export const POST = handle(schema, async (body, ctx) => {
  const result = await decideProposal(getDb(), {
    userId: ctx.userId,
    proposalId: body.proposalId,
    decision: body.decision,
    reason: body.reason,
  });

  return {
    proposalId: result.proposalId,
    status: result.status,
    applied: result.applied,
  };
});
