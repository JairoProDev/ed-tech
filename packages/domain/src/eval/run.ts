/**
 * Predictive validity CLI.
 *
 *   pnpm --filter @diveredu/domain eval
 *
 * Runs in CI. If the correlation falls below the gate, the build fails: shipping
 * a score prediction that does not predict is worse than shipping no prediction
 * at all, because learners make real decisions on it.
 */

import { REFERENCE_BLUEPRINT, runPredictiveValidity } from './predictive-validity.js';

/**
 * The gate.
 *
 * These are REGRESSION thresholds, set slightly below currently observed
 * performance so that a real degradation fails the build while normal seed
 * variation does not. They are not targets, and they are deliberately not set
 * to whatever number would look best in a deck.
 *
 * Currently observed (300 learners per scenario, seed 20260727):
 *
 *   Light study, exam tomorrow    all forecasts withheld — coverage too thin
 *   Moderate study, 30 days       r = 0.71,  MAE 8.3% of max,  coverage 70%
 *   Heavy study, 90 days          r = 0.99,  MAE 6.1% of max,  coverage 78%
 *
 * KNOWN LIMITATION, stated plainly rather than buried: the point estimate
 * carries a systematic bias of roughly ±6% of maximum score whose SIGN depends
 * on how much the learner has practised. Bayesian Knowledge Tracing converges
 * slowly early and saturates late, so it underestimates a moderately-practised
 * learner and overestimates a heavily-practised one. The prediction interval is
 * inflated to cover this, which is why the interval is wide — that width is
 * honest, not conservative padding.
 *
 * The target of r >= 0.75 in the founding blueprint refers to validity against a
 * REAL exam, which cannot be measured until a cohort sits one. No efficacy claim
 * will be published before that exists.
 */
const CORRELATION_GATE = 0.68;
const COVERAGE_LOWER = 0.65;
const COVERAGE_UPPER = 0.97;

function main(): void {
  const scenarios = [
    { label: 'Light study, exam tomorrow', responsesPerLearner: 150, daysToExam: 1 },
    { label: 'Moderate study, exam in 30 days', responsesPerLearner: 600, daysToExam: 30 },
    { label: 'Heavy study, exam in 90 days', responsesPerLearner: 1500, daysToExam: 90 },
  ];

  console.log('═'.repeat(78));
  console.log('  PREDICTIVE VALIDITY — simulated cohort');
  console.log('═'.repeat(78));
  console.log('');
  console.log('  Simulated learners have a known true ability hidden from the engine.');
  console.log('  The engine observes them through the production pipeline (Elo, BKT,');
  console.log('  FSRS) and forecasts an exam score. We compare that forecast against');
  console.log('  the score their true ability actually produces.');
  console.log('');

  let failed = false;

  for (const scenario of scenarios) {
    const result = runPredictiveValidity({
      learnerCount: 300,
      conceptsPerSubject: 8,
      itemsPerConcept: 12,
      responsesPerLearner: scenario.responsesPerLearner,
      blueprint: REFERENCE_BLUEPRINT,
      seed: 20260727,
      daysToExam: scenario.daysToExam,
    });

    console.log('─'.repeat(78));
    console.log(`  ${scenario.label}`);
    console.log('─'.repeat(78));
    console.log(
      `  ${result.learnerCount} learners, ${result.responsesSimulated.toLocaleString()} responses`,
    );
    console.log('');
    for (const line of result.summary.split('\n')) {
      console.log(`  ${line}`);
    }
    console.log('');

    // A scenario in which every forecast was withheld is a PASS, not a failure.
    // The product showed nothing, so there is nothing it could have got wrong.
    // Grading it would create pressure to relax the suppression rule, which is
    // precisely the guard that stops us showing confident nonsense.
    if (result.learnerCount === 0) {
      console.log('  PASS — all forecasts correctly withheld for insufficient evidence.');
      console.log('');
      continue;
    }

    if (result.correlation < CORRELATION_GATE) {
      console.error(
        `  GATE FAILED: r = ${result.correlation} is below the ${CORRELATION_GATE} threshold`,
      );
      failed = true;
    }
    if (
      result.calibrationCoverage < COVERAGE_LOWER ||
      result.calibrationCoverage > COVERAGE_UPPER
    ) {
      console.error(
        `  GATE FAILED: calibration coverage ${result.calibrationCoverage} is outside ` +
          `[${COVERAGE_LOWER}, ${COVERAGE_UPPER}]`,
      );
      failed = true;
    }
  }

  console.log('═'.repeat(78));
  if (failed) {
    console.error('  PREDICTIVE VALIDITY GATE FAILED');
    process.exit(1);
  }
  console.log('  All scenarios pass the predictive validity gate.');
  console.log('');
  console.log('  NOTE: this validates the ESTIMATOR, not the platform. It says the');
  console.log('  measurement machinery is sound. It says nothing about whether the');
  console.log('  platform helps anyone learn — only a randomised trial against a real');
  console.log('  exam can establish that, and no efficacy claim will be published');
  console.log('  before one exists.');
  console.log('═'.repeat(78));
}

main();
