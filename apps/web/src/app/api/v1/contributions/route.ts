import { createContributionRequest } from '@diveredu/contracts';
import { getDb } from '@diveredu/db';
import { handle, read, readPaging } from '@/server/http';
import { createContribution, listContributions } from '@/server/services/contribution-service';

export const dynamic = 'force-dynamic';

/**
 * POST /api/v1/contributions
 *
 * One endpoint, eleven formats. A worked example with justified steps, an
 * analogy, a counter-example, a mnemonic, a video, a simulation — all the same
 * write, because they all share the same concept binding, the same provenance
 * handling and the same path to publication. Splitting this per format would be
 * eleven chances for one route to skip the quarantine.
 *
 * Nothing contributed here carries evidential weight until the response data
 * says it should, and that is exactly what makes it safe to let anyone
 * contribute. Open the door completely; put the gate after the door.
 */
export const POST = handle(createContributionRequest, async (body, ctx) => {
  const result = await createContribution(getDb(), {
    userId: ctx.userId,
    conceptId: body.conceptId,
    contentKind: body.contentKind,
    title: body.title,
    body: body.body,
    mediaUrl: body.mediaUrl,
    durationSec: body.durationSec,
    language: body.language,
    styleTags: body.styleTags,
    steps: body.steps,
    scaffoldLevels: body.scaffoldLevels,
    parentExplanationId: body.parentExplanationId,
    provenance: body.provenance,
    generatorRef: body.generatorRef,
  });

  return {
    explanationId: result.explanationId,
    conceptId: result.conceptId,
    contentKind: result.contentKind,
    status: result.status,
    quarantine: result.quarantine,
    elementInteractivity: result.elementInteractivity,
    pathToPublication: result.pathToPublication,
    createdAt: result.createdAt.toISOString(),
  };
});

/**
 * GET /api/v1/contributions
 *
 * What this creator has made, and what it has been measured to be worth.
 *
 * `valueAdded` is causal — the effect on randomly-assigned learners relative to
 * a different explanation of the same concept — and it is null until there is
 * enough data. Null is returned as null rather than as zero, because "we have
 * not measured this yet" and "this had no effect" are different facts and a
 * creator deserves to be able to tell them apart.
 */
export const GET = read(async (ctx) => {
  const { limit, offset } = readPaging(ctx.query);
  const result = await listContributions(getDb(), ctx.userId, limit, offset);

  return {
    contributions: result.contributions.map((c) => ({
      explanationId: c.explanationId,
      conceptId: c.conceptId,
      conceptName: c.conceptName,
      contentKind: c.contentKind,
      title: c.title,
      status: c.status,
      quarantine: c.quarantine,
      impressions: c.impressions,
      valueAdded: c.valueAdded,
      valueAddedSe: c.valueAddedSe,
      sampleSize: c.sampleSize,
      createdAt: c.createdAt.toISOString(),
    })),
    total: result.total,
  };
});
