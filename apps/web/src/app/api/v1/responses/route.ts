import { submitResponseRequest } from '@diveredu/contracts';
import { getDb } from '@diveredu/db';
import { handle } from '@/server/http';
import { submitResponse } from '@/server/services/session-service';

export const dynamic = 'force-dynamic';

/**
 * POST /api/v1/responses
 *
 * Records one graded response.
 *
 * This is the write that matters. Everything Diveredu sells is derived from the
 * rows this endpoint appends, so it is transactional: the ledger append, the
 * mastery projection and the item calibration all commit together or none do.
 *
 * The answer key IS returned here, and that is correct: the learner has now
 * answered, and a wrong answer with no explanation is a wasted opportunity. The
 * distractor note tells them not merely that they were wrong but which specific
 * misconception produced the error.
 */
export const POST = handle(submitResponseRequest, async (body, ctx) => {
  const db = getDb();

  const result = await submitResponse(db, {
    userId: ctx.userId,
    sessionId: body.sessionId,
    itemId: body.itemId,
    chosenOption: body.chosenOption,
    timeMs: body.timeMs,
    confidence: body.confidence,
    hintsUsed: body.hintsUsed,
    focusLossEvents: body.focusLossEvents,
    now: body.answeredAt ? new Date(body.answeredAt) : undefined,
  });

  return {
    isCorrect: result.isCorrect,
    correctOption: result.correctOption,
    rationale: result.rationale,
    distractorNote: result.distractorNote,
    masteryBefore: round3(result.masteryBefore),
    masteryAfter: round3(result.masteryAfter),
    xpEarned: result.xpEarned,
    nextDueAt: result.nextDueAt?.toISOString() ?? null,
    unlockedConceptIds: result.unlockedConceptIds,
    countedAsEvidence: result.countedAsEvidence,
    evidenceNote: result.evidenceNote,
  };
});

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
