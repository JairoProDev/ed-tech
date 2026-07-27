import { topicRequestRequest } from '@diveredu/contracts';
import { getDb } from '@diveredu/db';
import { handle } from '@/server/http';
import { requestTopic } from '@/server/services/topic-service';

export const dynamic = 'force-dynamic';

/**
 * POST /api/v1/topics
 *
 * "Teach me X", where X may not exist yet.
 *
 * This is the endpoint that makes the library grow from demand rather than from
 * a content plan. Three outcomes, and the response says plainly which one
 * happened:
 *
 *   · We already have it → routed there. This is the DEFAULT, and the bias
 *     toward it is deliberate: a near-duplicate concept splits the response data
 *     so both copies stay permanently under-calibrated.
 *
 *   · We do not → generated on the spot, quarantined, and kept for the next
 *     person who asks. The learner can practise on it immediately; it moves
 *     nobody's mastery until 120 responses say it discriminates properly.
 *
 *   · We cannot → declined, with the reason, and the request recorded anyway.
 *     The log of what people asked for and did not get is the most honest
 *     roadmap this platform has.
 */
export const POST = handle(topicRequestRequest, async (body, ctx) => {
  const result = await requestTopic(getDb(), {
    userId: ctx.userId,
    query: body.query,
    programId: body.programId,
  });

  return {
    requestId: result.requestId,
    resolution: result.resolution,
    conceptId: result.conceptId,
    conceptSlug: result.conceptSlug,
    similarity: result.similarity,
    createdConceptId: result.createdConceptId,
    generatedItemIds: result.generatedItemIds,
    generationUnavailableReason: result.generationUnavailableReason,
    quarantine: result.quarantine,
    rationale: result.rationale,
  };
});
