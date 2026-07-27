import { getDb } from '@diveredu/db';
import { read } from '@/server/http';
import { getLearnerModel } from '@/server/services/learner-model-service';

export const dynamic = 'force-dynamic';

/**
 * GET /api/v1/learner-model?availableMinutes=…
 *
 * What we have measured about how this person learns, and what it implies for
 * the session they are about to start.
 *
 * Every field is something they DID. There is no learning style here and there
 * never will be — the meshing hypothesis has failed every controlled test it has
 * been given — and the response says so explicitly rather than leaving its
 * absence to be noticed. A platform that measures behaviour this closely is
 * exactly the kind that gets assumed to be doing it secretly.
 *
 * `personalised` is false below the observation threshold. Every number is still
 * returned, because a population prior is a better starting point than nothing,
 * but calling it personalisation when it is a default would be a lie the learner
 * has no way to check.
 */
export const GET = read(async (ctx) => {
  const availableMinutes = clampInt(ctx.query.get('availableMinutes'), 20, 3, 240);
  const now = new Date();

  const result = await getLearnerModel(getDb(), ctx.userId, {
    availableMinutes,
    currentHourUtc: now.getUTCHours(),
    now,
  });

  const { model, sessionShape, calibration } = result;

  return {
    userId: model.userId,
    personalised: result.personalised,
    observationCount: model.observationCount,

    secondsPerItem: model.secondsPerItem,
    sustainableSessionLength: model.sustainableSessionLength,
    productiveHoursUtc: model.productiveHours,
    calibrationBias: model.calibrationBias,
    selfDirectionTrust: model.selfDirectionTrust,
    learningRate: model.learningRate,
    frustrationTolerance: model.frustrationTolerance,

    formatPreferences: model.formatPreferences.map((f) => ({
      format: f.format,
      timesOffered: f.timesOffered,
      timesChosen: f.timesChosen,
      observedMasteryGain: f.observedMasteryGain,
    })),

    sessionShape: {
      targetItems: sessionShape.targetItems,
      estimatedMinutes: sessionShape.estimatedMinutes,
      frontLoadDifficulty: sessionShape.frontLoadDifficulty,
      interventionThreshold: sessionShape.interventionThreshold,
      rationale: sessionShape.rationale,
    },

    // Where they are confidently wrong. The most actionable thing this model
    // knows, and the one thing a learner cannot find alone: a blind spot is by
    // definition somewhere they are not looking.
    calibration: {
      band: calibration.band,
      bias: calibration.bias,
      resolution: calibration.resolution,
      sampleSize: calibration.sampleSize,
      blindSpots: calibration.blindSpots,
      feedback: calibration.feedback,
    },

    notModelled: 'learning style. The meshing hypothesis is unsupported.' as const,
  };
});

function clampInt(raw: string | null, fallback: number, min: number, max: number): number {
  if (raw === null) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
}
