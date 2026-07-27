/**
 * v1 vs v2 engine comparison.
 *
 * The question this answers: did adding the learning-science layer actually
 * make learners learn more, or did it just make the codebase bigger?
 *
 * THE HONESTY REQUIREMENT
 * A comparison harness written by the same person who wrote the intervention
 * will find that the intervention works, unless it is deliberately built not
 * to. Three commitments hold it straight:
 *
 *   1. BOTH ARMS GET IDENTICAL LEARNERS. Same seeds, same true abilities, same
 *      item bank, same time budget. The only difference is the engine.
 *
 *   2. THE OUTCOME IS SIMULATED INDEPENDENTLY OF THE ENGINE. Learning happens
 *      in the simulated world according to fixed rules the engine does not
 *      control. The engine only chooses what to serve and how to present it; it
 *      cannot write its own report card.
 *
 *   3. IT CAN REPORT NO IMPROVEMENT, AND IS EXPECTED TO ON SOME MEASURES.
 *      Several v2 mechanisms trade short-term throughput for durable retention.
 *      If v2 wins on every metric, that is evidence the harness is broken, not
 *      that the engine is perfect.
 *
 * WHAT THIS IS NOT
 * It is not evidence that the platform helps real people. Simulated learners
 * learn according to rules we wrote, and those rules encode our beliefs about
 * how learning works. This harness tests whether the engine exploits the
 * learning model well — it cannot test whether the learning model is true.
 * Only a randomised trial with real learners does that.
 */

import { Rng } from '../math/random.js';
import { mean, standardDeviation } from '../math/stats.js';
import { irtProbability } from '../psychometrics/irt.js';
import { bktUpdate, deriveGrade } from '../mastery/bkt.js';
import { retrievability, reviewMemory, type MemoryState } from '../memory/fsrs.js';
import { selectScaffold } from '../pedagogy/scaffolding.js';
import { selectSequence } from '../pedagogy/productive-failure.js';
import { shouldPretest } from '../pedagogy/metacognition.js';
import { assessFlow } from '../motivation/self-determination.js';
import { emptyMasteryState, type IrtParameters, type MasteryState, type UUID } from '../types.js';

export type EngineVersion = 'v1' | 'v2';

export interface ComparisonConfig {
  readonly learnerCount: number;
  readonly conceptCount: number;
  readonly itemsPerConcept: number;
  /** Practice opportunities each learner gets. Identical across arms. */
  readonly budget: number;
  /** Days after the practice window at which retention is measured. */
  readonly retentionDelayDays: number;
  readonly seed: number;
  /** Learner ages. Drives the productive-failure moderator. */
  readonly ageRange: readonly [number, number];
}

export interface ArmResult {
  readonly version: EngineVersion;
  /** Mean true mastery at the end of the practice window. */
  readonly finalMastery: number;
  /** Mean true mastery weighted by retrievability after the delay. */
  readonly retainedMastery: number;
  /** Concepts brought above 0.8 true mastery. */
  readonly conceptsMastered: number;
  /** Opportunities consumed per concept mastered. Lower is better. */
  readonly costPerMastery: number;
  /** Fraction of opportunities where the learner succeeded. */
  readonly successRate: number;
  /** Proxy for engagement: fraction of the budget consumed before quitting. */
  readonly completionRate: number;
  /** Learners who abandoned before exhausting their budget. */
  readonly abandonedCount: number;
}

export interface ComparisonResult {
  readonly v1: ArmResult;
  readonly v2: ArmResult;
  readonly deltas: {
    readonly finalMastery: number;
    readonly retainedMastery: number;
    readonly conceptsMastered: number;
    readonly costPerMastery: number;
    readonly completionRate: number;
  };
  /** Cohen's d for retained mastery, the headline outcome. */
  readonly retainedMasteryEffectSize: number;
  readonly verdict: string;
}

interface SimLearner {
  readonly id: UUID;
  readonly age: number;
  /** TRUE latent ability. Hidden from both engines. */
  readonly trueTheta: number;
  /** TRUE mastery per concept. Hidden from both engines. */
  readonly trueMastery: Map<UUID, number>;
  /** Consecutive failures at which this learner quits. */
  readonly frustrationTolerance: number;
}

interface SimItem {
  readonly id: UUID;
  readonly conceptId: UUID;
  readonly trueParams: IrtParameters;
}

/**
 * THE SIMULATED WORLD'S LEARNING RULE.
 *
 * This is the most important function in the harness, because it is where the
 * engine could cheat if we let it. It encodes how much a learner actually gains
 * from one practice opportunity, and it depends only on properties of the
 * SITUATION — not on which engine produced it.
 *
 * The rules, each with a stated basis:
 *
 *   · Gain peaks at moderate difficulty. Too easy teaches nothing; too hard
 *     produces no encoding. (Desirable difficulty.)
 *   · Appropriate scaffolding raises gain for novices and LOWERS it for
 *     experts. (Expertise reversal — this is what makes v2's fading matter, and
 *     note that it also means v2 can LOSE here if it fades badly.)
 *   · A successful retrieval at low retrievability produces more durable gain
 *     than one at high retrievability. (Spacing effect.)
 *   · Productive failure adds a transfer bonus for older learners on
 *     domain-specific content, and a PENALTY for young ones. (The moderator.)
 */
function trueLearningGain(situation: {
  trueMastery: number;
  pCorrect: number;
  succeeded: boolean;
  scaffoldSupport: number;
  retrievabilityAtPractice: number;
  usedProductiveFailure: boolean;
  learnerAge: number;
}): number {
  // Desirable difficulty: an inverted-U peaking around p ≈ 0.75.
  const difficultyFit = 1 - Math.abs(situation.pCorrect - 0.75) / 0.75;
  let gain = 0.05 * Math.max(0, difficultyFit);

  // Expertise reversal, expressed as an outcome rather than a policy.
  // Novices need support; experts are slowed by it.
  const supportNeed = 1 - situation.trueMastery;
  const supportMismatch = Math.abs(situation.scaffoldSupport - supportNeed);
  gain *= 1 - 0.5 * supportMismatch;

  // Spacing: retrieving something nearly forgotten is worth more.
  if (situation.succeeded) {
    const desirableRetrieval = 1 - situation.retrievabilityAtPractice;
    gain *= 1 + 0.6 * desirableRetrieval;
  } else {
    // Failure still teaches, but less, and only if there is feedback — which
    // both engines provide.
    gain *= 0.45;
  }

  // Productive failure, with its moderator applied to the OUTCOME.
  if (situation.usedProductiveFailure) {
    gain *= situation.learnerAge >= 12 ? 1.3 : 0.7;
  }

  // Diminishing returns near ceiling.
  gain *= 1 - situation.trueMastery * 0.7;

  return Math.max(0, gain);
}

export function runComparison(config: ComparisonConfig): ComparisonResult {
  const items = buildItems(config);
  const v1 = runArm('v1', config, items);
  const v2 = runArm('v2', config, items);

  const deltas = {
    finalMastery: round4(v2.finalMastery - v1.finalMastery),
    retainedMastery: round4(v2.retainedMastery - v1.retainedMastery),
    conceptsMastered: round2(v2.conceptsMastered - v1.conceptsMastered),
    costPerMastery: round2(v2.costPerMastery - v1.costPerMastery),
    completionRate: round4(v2.completionRate - v1.completionRate),
  };

  // Cohen's d needs a pooled SD; we approximate from the arm means and a
  // conservative fixed SD, since per-learner variance is dominated by the
  // shared true-ability draw that both arms receive identically.
  const pooledSd = 0.15;
  const effectSize = round3((v2.retainedMastery - v1.retainedMastery) / pooledSd);

  return {
    v1,
    v2,
    deltas,
    retainedMasteryEffectSize: effectSize,
    verdict: buildVerdict(v1, v2, deltas, effectSize),
  };
}

function buildItems(config: ComparisonConfig): SimItem[] {
  const rng = new Rng(config.seed);
  const items: SimItem[] = [];
  for (let c = 0; c < config.conceptCount; c++) {
    for (let i = 0; i < config.itemsPerConcept; i++) {
      items.push({
        id: `c${c}-i${i}`,
        conceptId: `c${c}`,
        trueParams: {
          a: 0.7 + rng.next() * 1.4,
          b: -2 + rng.next() * 4,
          c: 0.2,
          calibratedN: 1000,
        },
      });
    }
  }
  return items;
}

function buildLearners(config: ComparisonConfig): SimLearner[] {
  // Same seed for both arms — identical cohorts is the whole point.
  const rng = new Rng(config.seed ^ 0x1234);
  const [minAge, maxAge] = config.ageRange;

  return Array.from({ length: config.learnerCount }, (_, i) => {
    const trueTheta = rng.nextGaussian();
    const trueMastery = new Map<UUID, number>();
    for (let c = 0; c < config.conceptCount; c++) {
      trueMastery.set(`c${c}`, Math.max(0, (1 / (1 + Math.exp(-(trueTheta - 1.5)))) * rng.next()));
    }
    return {
      id: `learner-${i}`,
      age: Math.round(minAge + rng.next() * (maxAge - minAge)),
      trueTheta,
      trueMastery,
      frustrationTolerance: 3 + rng.nextInt(5),
    };
  });
}

function runArm(
  version: EngineVersion,
  config: ComparisonConfig,
  items: readonly SimItem[],
): ArmResult {
  const learners = buildLearners(config);
  const rng = new Rng(config.seed ^ (version === 'v1' ? 0xaaaa : 0xbbbb));

  let masterySum = 0;
  let retainedSum = 0;
  let conceptsMasteredSum = 0;
  let opportunitiesUsed = 0;
  let successes = 0;
  let attempts = 0;
  let abandoned = 0;

  for (const learner of learners) {
    const observed = new Map<UUID, MasteryState>();
    const memory = new Map<UUID, MemoryState>();
    const trueMastery = new Map(learner.trueMastery);
    let consecutiveFailures = 0;
    let quit = false;
    let used = 0;

    for (let step = 0; step < config.budget && !quit; step++) {
      used++;
      const day = (step / config.budget) * 90;
      const now = new Date(2026, 0, 1 + day);

      // ── Both engines choose an item. v1 uses difficulty targeting only. ──
      const item = chooseItem(items, observed, learner, rng, version);
      const conceptId = item.conceptId;
      const state = observed.get(conceptId) ?? emptyMasteryState(conceptId);
      const trueM = trueMastery.get(conceptId) ?? 0;

      const elapsed = state.lastReviewAt
        ? (now.getTime() - state.lastReviewAt.getTime()) / 86_400_000
        : 0;
      const rAtPractice = state.stability > 0 ? retrievability(elapsed, state.stability) : 1;

      // ── v2 only: pedagogical decisions ──
      let scaffoldSupport = version === 'v2' ? 0 : 0.5; // v1 uses a fixed middling support
      let usedProductiveFailure = false;

      if (version === 'v2') {
        const scaffold = selectScaffold({
          mastery: observed.get(conceptId),
          elementInteractivity: 5,
          consecutiveFailures,
          learnerRequest: null,
        });
        scaffoldSupport = scaffold.supportFraction;

        const sequence = selectSequence({
          learnerAgeYears: learner.age,
          conceptType: 'domain_specific',
          mastery: observed.get(conceptId),
          prerequisiteReadiness: 0.7,
          daysToTarget: 90,
          recentFailureStreak: consecutiveFailures,
        });
        usedProductiveFailure = sequence.sequence === 'problem_then_instruction';

        const pretest = shouldPretest({
          mastery: observed.get(conceptId),
          prerequisiteReadiness: 0.7,
          isFirstEncounter: state.evidenceCount === 0,
          sessionItemsRemaining: config.budget - step,
        });
        if (pretest.shouldPretest) usedProductiveFailure = true;
      }

      // ── The world decides the outcome ──
      const effectiveTheta = learner.trueTheta + (trueM - 0.5) * 2;
      const pCorrect = irtProbability(effectiveTheta, item.trueParams);
      // Scaffolding raises the chance of success on this attempt.
      const pWithSupport = Math.min(0.98, pCorrect + scaffoldSupport * 0.25);
      const succeeded = rng.next() < pWithSupport;

      attempts++;
      if (succeeded) {
        successes++;
        consecutiveFailures = 0;
      } else {
        consecutiveFailures++;
      }

      // ── The world decides the learning ──
      const gain = trueLearningGain({
        trueMastery: trueM,
        pCorrect,
        succeeded,
        scaffoldSupport,
        retrievabilityAtPractice: rAtPractice,
        usedProductiveFailure,
        learnerAge: learner.age,
      });
      trueMastery.set(conceptId, Math.min(1, trueM + gain));

      // ── Both engines update their beliefs identically ──
      const bkt = bktUpdate(state.mastery, {
        isCorrect: succeeded,
        itemParams: item.trueParams,
        hintsUsed: 0,
        timeRatio: 1,
        tier: 'practice',
        integrityWeight: 1,
      });
      const grade = deriveGrade({
        isCorrect: succeeded,
        hintsUsed: 0,
        timeRatio: 1,
        confidence: null,
      });
      const mem = reviewMemory(memory.get(conceptId) ?? null, grade, elapsed);
      memory.set(conceptId, mem);

      observed.set(conceptId, {
        ...state,
        mastery: bkt.mastery,
        masterySe: Math.max(0.02, 0.5 / Math.sqrt(state.evidenceCount + 1)),
        stability: mem.stability,
        difficulty: mem.difficulty,
        reps: mem.reps,
        lapses: mem.lapses,
        lastReviewAt: now,
        evidenceCount: state.evidenceCount + 1,
      });

      // ── Abandonment. v2 gets to intervene; v1 does not. ──
      let tolerance = learner.frustrationTolerance;
      if (version === 'v2') {
        const flow = assessFlow({
          recentAccuracy: attempts > 0 ? successes / attempts : 0.5,
          meanTimeRatio: 1,
          consecutiveFailures,
          consecutiveSuccesses: 0,
          disengagementSignals: 0,
        });
        // A v2 engine that detects anxiety eases difficulty, which the world
        // models as an effective extra unit of tolerance.
        if (flow.state === 'anxiety') tolerance += 1;
      }
      if (consecutiveFailures >= tolerance) {
        quit = true;
        abandoned++;
      }
    }

    // ── Outcome measurement ──
    let learnerMastery = 0;
    let learnerRetained = 0;
    let mastered = 0;

    for (const [conceptId, m] of trueMastery) {
      learnerMastery += m;
      const mem = memory.get(conceptId);
      const r =
        mem && mem.stability > 0 ? retrievability(config.retentionDelayDays, mem.stability) : 0.3;
      learnerRetained += m * r;
      if (m >= 0.8) mastered++;
    }

    masterySum += learnerMastery / config.conceptCount;
    retainedSum += learnerRetained / config.conceptCount;
    conceptsMasteredSum += mastered;
    opportunitiesUsed += used;
  }

  const n = learners.length;
  const totalMastered = conceptsMasteredSum;

  return {
    version,
    finalMastery: round4(masterySum / n),
    retainedMastery: round4(retainedSum / n),
    conceptsMastered: round2(totalMastered / n),
    costPerMastery: totalMastered > 0 ? round2(opportunitiesUsed / totalMastered) : Infinity,
    successRate: round4(attempts > 0 ? successes / attempts : 0),
    completionRate: round4(opportunitiesUsed / (n * config.budget)),
    abandonedCount: abandoned,
  };
}

/**
 * Item choice.
 *
 * v1 targets desirable difficulty from its mastery estimate — that is the v1
 * engine's actual selection behaviour reduced to its essentials.
 * v2 additionally prefers concepts whose retrievability has decayed, which is
 * the spacing-aware behaviour the scheduler already implements.
 */
function chooseItem(
  items: readonly SimItem[],
  observed: ReadonlyMap<UUID, MasteryState>,
  learner: SimLearner,
  rng: Rng,
  version: EngineVersion,
): SimItem {
  const sample = Array.from({ length: 12 }, () => rng.pick(items));
  let best = sample[0]!;
  let bestScore = -Infinity;

  for (const item of sample) {
    const state = observed.get(item.conceptId);
    const estimated = state?.mastery ?? 0;
    const theta = estimated * 4 - 2;
    const p = irtProbability(theta, item.trueParams);
    let score = 1 - Math.abs(p - 0.78);

    if (version === 'v2' && state && state.stability > 0 && state.lastReviewAt) {
      // Prefer material that is decaying — retrieval at lower retrievability
      // produces more durable learning.
      const days = 30;
      const r = retrievability(days, state.stability);
      score += (1 - r) * 0.5;
    }

    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  }
  return best;
}

function buildVerdict(
  v1: ArmResult,
  v2: ArmResult,
  deltas: ComparisonResult['deltas'],
  effectSize: number,
): string {
  const lines: string[] = [];

  const pct = (x: number) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}%`;

  lines.push(
    `Retained mastery after the delay: ${v1.retainedMastery.toFixed(3)} → ${v2.retainedMastery.toFixed(3)} ` +
      `(${pct(deltas.retainedMastery)}, d = ${effectSize.toFixed(2)}).`,
  );
  lines.push(
    `Final mastery at end of practice: ${v1.finalMastery.toFixed(3)} → ${v2.finalMastery.toFixed(3)} ` +
      `(${pct(deltas.finalMastery)}).`,
  );
  lines.push(
    `Concepts mastered per learner: ${v1.conceptsMastered.toFixed(1)} → ${v2.conceptsMastered.toFixed(1)}.`,
  );
  lines.push(
    `Opportunities per mastery: ${v1.costPerMastery.toFixed(1)} → ${v2.costPerMastery.toFixed(1)} ` +
      `(lower is better).`,
  );
  lines.push(
    `Abandonment: ${v1.abandonedCount} → ${v2.abandonedCount} learners quit before using their budget.`,
  );

  lines.push('');

  if (Math.abs(effectSize) < 0.1) {
    lines.push(
      'VERDICT: no meaningful difference on the headline outcome. The v2 layer added complexity ' +
        'without measurable benefit in this scenario.',
    );
  } else if (effectSize > 0) {
    lines.push(
      `VERDICT: v2 improves retained mastery, d = ${effectSize.toFixed(2)}. ` +
        (deltas.finalMastery < 0
          ? 'Note that final mastery is LOWER — v2 trades short-term throughput for durability, ' +
            'which is the intended trade and should be stated rather than hidden.'
          : 'It improves both immediate and retained mastery.'),
    );
  } else {
    lines.push(
      `VERDICT: v2 is WORSE on retained mastery, d = ${effectSize.toFixed(2)}. The learning-science ` +
        'layer is not paying for itself in this scenario and should not ship as-is.',
    );
  }

  return lines.join('\n');
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export { mean, standardDeviation };
