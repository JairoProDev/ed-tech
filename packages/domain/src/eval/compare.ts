/**
 * v1 vs v2 comparison CLI.
 *
 *   pnpm --filter @diveredu/domain compare
 *
 * Runs several scenarios, because an intervention that helps one population can
 * harm another — which is precisely the productive-failure moderator, and the
 * reason a single headline number would be misleading.
 */

import { runComparison, type ComparisonConfig } from './engine-comparison.js';

const SCENARIOS: readonly { label: string; config: ComparisonConfig }[] = [
  {
    label: 'Secondary students (ages 13–17), generous budget',
    config: {
      learnerCount: 400,
      conceptCount: 30,
      itemsPerConcept: 10,
      budget: 400,
      retentionDelayDays: 30,
      seed: 20260727,
      ageRange: [13, 17],
    },
  },
  {
    label: 'Primary children (ages 8–11) — the moderator population',
    config: {
      learnerCount: 400,
      conceptCount: 30,
      itemsPerConcept: 10,
      budget: 400,
      retentionDelayDays: 30,
      seed: 20260727,
      ageRange: [8, 11],
    },
  },
  {
    label: 'Adult learners, tight budget',
    config: {
      learnerCount: 400,
      conceptCount: 30,
      itemsPerConcept: 10,
      budget: 120,
      retentionDelayDays: 60,
      seed: 20260727,
      ageRange: [22, 40],
    },
  },
];

function main(): void {
  console.log('═'.repeat(78));
  console.log('  ENGINE COMPARISON — v1 (measurement only) vs v2 (+ learning science)');
  console.log('═'.repeat(78));
  console.log('');
  console.log('  Identical cohorts, identical item banks, identical budgets. The only');
  console.log('  difference is the engine. Learning happens in the simulated world by');
  console.log('  fixed rules neither engine controls, so neither can write its own');
  console.log('  report card.');
  console.log('');

  for (const scenario of SCENARIOS) {
    const result = runComparison(scenario.config);

    console.log('─'.repeat(78));
    console.log(`  ${scenario.label}`);
    console.log('─'.repeat(78));
    console.log(
      `  ${scenario.config.learnerCount} learners · ${scenario.config.conceptCount} concepts · ` +
        `${scenario.config.budget} opportunities · retention measured at +${scenario.config.retentionDelayDays}d`,
    );
    console.log('');
    for (const line of result.verdict.split('\n')) {
      console.log(`  ${line}`);
    }
    console.log('');
  }

  console.log('═'.repeat(78));
  console.log('  WHAT THIS DOES NOT SHOW');
  console.log('');
  console.log('  Simulated learners learn according to rules we wrote, which encode our');
  console.log('  beliefs about how learning works. This tests whether the engine exploits');
  console.log('  the learning model well. It cannot test whether the model is true — only');
  console.log('  a randomised trial with real learners does that.');
  console.log('═'.repeat(78));
}

main();
