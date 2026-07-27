/**
 * Metacognition: calibration, pretesting, and elaboration prompts.
 *
 * Three interventions that share a mechanism — they make the learner's own
 * thinking visible to them — and one property that makes them unusually cheap
 * for us: we already capture declared confidence before every answer, so
 * calibration comes almost free from data we collect anyway.
 */

import { clamp, mean, pearson } from '../math/stats.js';
import type { MasteryState, UUID } from '../types.js';

// ─────────────────────────────────────────────────────────────────────────────
// Calibration
// ─────────────────────────────────────────────────────────────────────────────

/**
 * How well a learner's confidence tracks their actual accuracy.
 *
 * Learners are systematically OVERCONFIDENT, and overconfidence is expensive in
 * a specific way: it causes them to stop studying material they have not
 * learned. The learner who says "I know this" and is wrong 40% of the time will
 * allocate their scarce study time to the wrong topics, and no amount of good
 * scheduling fixes a learner who overrides it.
 *
 * Fluency is the usual culprit. Re-reading makes material feel familiar, and
 * familiarity is misread as knowing. Retrieval practice feels harder and
 * produces better learning, which is exactly why learners rate it lower.
 */
export interface CalibrationObservation {
  /** Declared 1..5 BEFORE seeing the options. */
  readonly confidence: number;
  readonly isCorrect: boolean;
  readonly conceptId: UUID;
}

export interface CalibrationReport {
  /** Mean(confidence as probability) − Mean(accuracy). Positive = overconfident. */
  readonly bias: number;
  /** Correlation between confidence and correctness. Higher is better discrimination. */
  readonly resolution: number;
  readonly sampleSize: number;
  readonly band: 'well_calibrated' | 'overconfident' | 'underconfident' | 'insufficient_data';
  /** Concepts where the learner is most dangerously overconfident. */
  readonly blindSpots: readonly { conceptId: UUID; bias: number; n: number }[];
  readonly feedback: string;
}

/** Minimum observations before we say anything about a learner's calibration. */
export const MIN_CALIBRATION_SAMPLE = 25;

/** Confidence 1..5 mapped to a probability. 1 = pure guess on 5 options. */
function confidenceToProbability(confidence: number): number {
  const scale = [0.2, 0.35, 0.55, 0.75, 0.95];
  return scale[clamp(Math.round(confidence), 1, 5) - 1]!;
}

export function assessCalibration(
  observations: readonly CalibrationObservation[],
): CalibrationReport {
  if (observations.length < MIN_CALIBRATION_SAMPLE) {
    return {
      bias: 0,
      resolution: 0,
      sampleSize: observations.length,
      band: 'insufficient_data',
      blindSpots: [],
      feedback: `${observations.length} of ${MIN_CALIBRATION_SAMPLE} rated answers needed before we can say anything useful about your self-assessment.`,
    };
  }

  const confidences = observations.map((o) => confidenceToProbability(o.confidence));
  const outcomes = observations.map((o) => (o.isCorrect ? 1 : 0));

  const bias = mean(confidences) - mean(outcomes);
  const resolution = pearson(confidences, outcomes);

  // Per-concept blind spots: where confidence most exceeds performance.
  const byConcept = new Map<UUID, { conf: number[]; correct: number[] }>();
  for (const o of observations) {
    const bucket = byConcept.get(o.conceptId) ?? { conf: [], correct: [] };
    bucket.conf.push(confidenceToProbability(o.confidence));
    bucket.correct.push(o.isCorrect ? 1 : 0);
    byConcept.set(o.conceptId, bucket);
  }

  const blindSpots: { conceptId: UUID; bias: number; n: number }[] = [];
  for (const [conceptId, bucket] of byConcept) {
    if (bucket.conf.length < 5) continue;
    const conceptBias = mean(bucket.conf) - mean(bucket.correct);
    if (conceptBias > 0.15) {
      blindSpots.push({ conceptId, bias: round3(conceptBias), n: bucket.conf.length });
    }
  }
  blindSpots.sort((a, b) => b.bias - a.bias);

  const band: CalibrationReport['band'] =
    bias > 0.12 ? 'overconfident' : bias < -0.12 ? 'underconfident' : 'well_calibrated';

  return {
    bias: round3(bias),
    resolution: round3(resolution),
    sampleSize: observations.length,
    band,
    blindSpots: blindSpots.slice(0, 5),
    feedback: calibrationFeedback(band, bias, resolution),
  };
}

/**
 * Calibration feedback.
 *
 * Deliberately framed as a skill to develop rather than a flaw, because the
 * intervention only works if the learner keeps rating honestly. Telling someone
 * they are overconfident in a way that stings produces defensively conservative
 * ratings, which destroys the signal.
 */
function calibrationFeedback(
  band: CalibrationReport['band'],
  bias: number,
  resolution: number,
): string {
  const pts = Math.abs(bias * 100).toFixed(0);

  switch (band) {
    case 'overconfident':
      return (
        `You are rating yourself about ${pts} points higher than you score. That is the single ` +
        'most common pattern in learners and it matters, because it makes you stop studying ' +
        'things you have not learned yet. Material that feels familiar is not the same as ' +
        'material you can produce under pressure.'
      );
    case 'underconfident':
      return (
        `You are rating yourself about ${pts} points lower than you score. You know more than ` +
        'you think. Trusting yourself a little more will let you move on from material you ' +
        'have already got.'
      );
    case 'well_calibrated':
      return resolution > 0.4
        ? 'Your self-assessment is accurate and it discriminates well — you can tell which ' +
            'things you know and which you do not. That is genuinely rare and it makes your ' +
            'own study decisions trustworthy.'
        : 'Your average confidence matches your average score, but it does not yet ' +
            'distinguish well between the things you know and the things you do not.';
    case 'insufficient_data':
      return '';
  }
}

/**
 * Should we ask this learner to rate confidence on this item?
 *
 * Asking on every single item is a tax on flow and produces habituated
 * rating rather than genuine judgement. We sample: enough for a reliable
 * estimate, rare enough to stay meaningful.
 */
export function shouldRequestConfidence(params: {
  itemsAnsweredThisSession: number;
  totalRatedObservations: number;
  calibrationBand: CalibrationReport['band'];
}): boolean {
  // Early on, gather aggressively — we need a baseline.
  if (params.totalRatedObservations < MIN_CALIBRATION_SAMPLE) {
    return params.itemsAnsweredThisSession % 2 === 0;
  }
  // A miscalibrated learner benefits from the prompt itself, which forces the
  // judgement they are getting wrong.
  if (params.calibrationBand === 'overconfident') {
    return params.itemsAnsweredThisSession % 3 === 0;
  }
  return params.itemsAnsweredThisSession % 6 === 0;
}

// ─────────────────────────────────────────────────────────────────────────────
// Pretesting
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Pretesting: asking about material before it has been taught.
 *
 * EVIDENCE: prequestioning enhances learning — **but only when the learner gets
 * the correct answer afterwards.** Without feedback, a pretest is just a
 * confusing experience with no upside.
 *
 * The mechanism overlaps productive failure: the failed retrieval attempt marks
 * the gap, and subsequent instruction lands on a prepared mind. Unlike
 * productive failure, pretesting is cheap, brief, and has no age moderator
 * against it, which makes it usable where PS-I is not.
 */
export interface PretestDecision {
  readonly shouldPretest: boolean;
  readonly rationale: string;
  /** MUST be honoured. Pretesting without feedback is net-negative. */
  readonly requiresImmediateFeedback: true;
}

export function shouldPretest(params: {
  mastery: MasteryState | undefined;
  prerequisiteReadiness: number;
  isFirstEncounter: boolean;
  sessionItemsRemaining: number;
}): PretestDecision {
  const mastery = params.mastery?.mastery ?? 0;

  if (!params.isFirstEncounter || mastery > 0.3) {
    return {
      shouldPretest: false,
      requiresImmediateFeedback: true,
      rationale: 'Not a first encounter — this is retrieval practice, not pretesting.',
    };
  }

  // With no prerequisite foundation, a pretest cannot activate anything.
  if (params.prerequisiteReadiness < 0.35) {
    return {
      shouldPretest: false,
      requiresImmediateFeedback: true,
      rationale: 'Too little prior knowledge for a prequestion to activate anything. Teach first.',
    };
  }

  // A pretest costs an item and its feedback. Not worth starting at the end of
  // a session where the feedback would be rushed or skipped.
  if (params.sessionItemsRemaining < 3) {
    return {
      shouldPretest: false,
      requiresImmediateFeedback: true,
      rationale: 'Too few items left for the pretest and its feedback to both land.',
    };
  }

  return {
    shouldPretest: true,
    requiresImmediateFeedback: true,
    rationale:
      'You have not seen this before. Have a go anyway — getting it wrong first makes the ' +
      'explanation stick better than reading it cold. You will see the answer immediately.',
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Elaboration
// ─────────────────────────────────────────────────────────────────────────────

export type ElaborationPrompt =
  | 'why_does_this_work'
  | 'how_does_this_differ'
  | 'when_would_this_fail'
  | 'explain_to_a_beginner'
  | 'connect_to_known';

export interface ElaborationRequest {
  readonly prompt: ElaborationPrompt;
  readonly question: string;
  readonly relatedConceptId: UUID | null;
}

/**
 * Choose an elaborative prompt.
 *
 * Self-explanation has robust moderate effects, but learners do not do it
 * spontaneously — it has to be prompted. Which prompt depends on where the
 * learner is: a novice needs to build the causal story, an intermediate needs
 * to discriminate between confusable concepts, and someone approaching mastery
 * needs to find the boundary conditions.
 *
 * Returns null when elaboration would interrupt rather than help. Prompting on
 * every item turns a powerful technique into an irritation that gets dismissed
 * unread.
 */
export function selectElaborationPrompt(params: {
  mastery: number;
  justAnsweredCorrectly: boolean;
  confusableConceptId: UUID | null;
  itemsSinceLastPrompt: number;
  conceptName: string;
}): ElaborationRequest | null {
  // Never interrupt more than roughly one item in five.
  if (params.itemsSinceLastPrompt < 5) return null;

  // A wrong answer already has the rationale and the distractor note attached.
  // Adding an open prompt on top competes with feedback the learner needs.
  if (!params.justAnsweredCorrectly) return null;

  // Approaching mastery: find the edges.
  if (params.mastery > 0.75) {
    return {
      prompt: 'when_would_this_fail',
      relatedConceptId: null,
      question: `In one line: when does ${params.conceptName} NOT apply? Knowing the boundary is what separates knowing a rule from understanding it.`,
    };
  }

  // Intermediate with a known confusable neighbour: discriminate.
  if (params.confusableConceptId !== null && params.mastery > 0.45) {
    return {
      prompt: 'how_does_this_differ',
      relatedConceptId: params.confusableConceptId,
      question: `What tells you to use this rather than the similar method you learned earlier? Telling them apart is usually where marks are lost.`,
    };
  }

  // Building: construct the causal explanation.
  if (params.mastery > 0.3) {
    return {
      prompt: 'why_does_this_work',
      relatedConceptId: null,
      question: `Why does that work? Say it in your own words — explaining it is what turns a remembered procedure into something you can rebuild if you forget it.`,
    };
  }

  return {
    prompt: 'connect_to_known',
    relatedConceptId: null,
    question: `What does ${params.conceptName} remind you of? Hooking new material onto something you already know is the cheapest way to make it stick.`,
  };
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
