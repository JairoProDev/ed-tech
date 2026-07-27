import { getDb } from '@diveredu/db';
import { read } from '@/server/http';
import { topDemand } from '@/server/services/topic-service';

export const dynamic = 'force-dynamic';

/**
 * GET /api/v1/demand?days=30
 *
 * What learners asked to study, ranked by how often — and how much of it we
 * could actually serve.
 *
 * This is the roadmap. Not a survey and not a guess about what the market wants:
 * a log of what people typed into the box when they wanted to learn something,
 * with `unsatisfied` counting the times we had nothing for them. A query that
 * appears forty times with zero satisfied is the highest-value thing anyone on
 * this platform could go and build.
 */
export const GET = read(async (ctx) => {
  const days = clampInt(ctx.query.get('days'), 30, 1, 365);
  const limit = clampInt(ctx.query.get('limit'), 50, 1, 200);

  const rows = await topDemand(getDb(), days, limit);

  return {
    windowDays: days,
    demand: rows.map((row) => ({
      query: row.query,
      requestCount: row.requestCount,
      satisfiedCount: row.satisfiedCount,
      unsatisfiedCount: row.requestCount - row.satisfiedCount,
      lastRequestedAt: row.lastRequestedAt.toISOString(),
    })),
  };
});

function clampInt(raw: string | null, fallback: number, min: number, max: number): number {
  if (raw === null) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
}
