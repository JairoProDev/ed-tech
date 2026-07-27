import { getDb } from '@diveredu/db';
import { read, readPaging } from '@/server/http';
import { listProposals } from '@/server/services/graph-service';

export const dynamic = 'force-dynamic';

const VALID_STATUSES = new Set(['proposed', 'auto_applied', 'approved', 'rejected', 'reverted']);

/**
 * GET /api/v1/graph/proposals?status=proposed
 *
 * The review queue for the living graph: every change the platform's own data
 * has proposed to the concept map, with the evidence behind it.
 *
 * `autoAppliedCount` is surfaced on every response, not because a caller asked
 * for it but because a number that only ever goes up unattended is the first
 * sign that the automatic path has become too permissive. Strength adjustments
 * apply without a human; if that count is climbing while the review queue stays
 * empty, the graph is being rewritten by a process nobody is watching.
 */
export const GET = read(async (ctx) => {
  const requested = ctx.query.get('status');
  const status = requested && VALID_STATUSES.has(requested) ? requested : null;
  const { limit, offset } = readPaging(ctx.query);

  const result = await listProposals(getDb(), { status, limit, offset });

  return {
    proposals: result.proposals.map((p) => ({
      id: p.id,
      kind: p.kind,
      fromConcept: p.fromConcept,
      fromConceptName: p.fromConceptName,
      toConcept: p.toConcept,
      toConceptName: p.toConceptName,
      currentStrength: p.currentStrength,
      proposedStrength: p.proposedStrength,
      evidence: p.evidence,
      sampleSize: p.sampleSize,
      confidence: p.confidence,
      rationale: p.rationale,
      status: p.status,
      createdAt: p.createdAt.toISOString(),
      decidedAt: p.decidedAt?.toISOString() ?? null,
    })),
    total: result.total,
    autoAppliedCount: result.autoAppliedCount,
  };
});
