import { createSessionRequest } from '@diveredu/contracts';
import { getDb } from '@diveredu/db';
import { handle } from '@/server/http';
import { startSession } from '@/server/services/session-service';

export const dynamic = 'force-dynamic';

/**
 * POST /api/v1/sessions
 *
 * Starts a practice session and returns the full item queue up front.
 *
 * The whole queue is returned rather than one item at a time because a complete
 * session must run with no network (architectural rule #4). In the markets this
 * is built for, an intermittent connection is the normal case, not the
 * exception, and a product that stalls mid-session is a product nobody finishes.
 *
 * Items are serialised through `toSafeItem` inside the service. No route in this
 * codebase references the answer-key column directly, and CI greps for it.
 */
export const POST = handle(createSessionRequest, async (body, ctx) => {
  const db = getDb();

  const result = await startSession(db, {
    userId: ctx.userId,
    goalId: body.goalId,
    kind: body.kind,
    tier: body.tier,
    length: body.length,
    deviceFingerprint: body.deviceFingerprint,
  });

  return {
    sessionId: result.sessionId,
    kind: body.kind,
    tier: body.tier,
    startedAt: result.startedAt.toISOString(),
    items: result.items,
    offlineBundle: {
      conceptIds: [...new Set(result.items.map((i) => i.conceptId))],
      // A queue held longer than this may be scheduling against a stale mastery
      // estimate, so the client is told to re-sync rather than submit blind.
      expiresAt: new Date(result.startedAt.getTime() + 24 * 3600_000).toISOString(),
    },
  };
});
