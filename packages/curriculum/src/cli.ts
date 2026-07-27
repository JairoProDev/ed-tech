/**
 * Curriculum CLI.
 *
 *   compile  validate everything and emit normalised JSON for import
 *   lint     validate only; non-zero exit on any error. Runs in CI.
 *   report   human-readable deliverability analysis per program
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { loadCurriculumDirectory, type CompileResult } from './compiler.js';
import { curriculaDir, generatedDir } from './repo-root.js';

// Derived from this file's location, not from the working directory: these
// scripts are run both from the repo root and from a package directory, and a
// cwd-relative default silently resolves to a path that does not exist.
const DEFAULT_DIR = curriculaDir();
const DEFAULT_OUT = generatedDir();

function printIssues(result: CompileResult): void {
  const errors = result.issues.filter((i) => i.severity === 'error');
  const warnings = result.issues.filter((i) => i.severity === 'warning');

  for (const issue of warnings) {
    console.warn(`  warning  ${issue.file}: ${issue.message}`);
  }
  for (const issue of errors) {
    console.error(`  ERROR    ${issue.file}: ${issue.message}`);
  }

  console.log('');
  console.log(
    `${result.curricula.length} file(s), ${result.conceptIndex.size} concepts, ` +
      `${errors.length} error(s), ${warnings.length} warning(s)`,
  );
}

async function main(): Promise<void> {
  const [command = 'lint', dirArg] = process.argv.slice(2);
  const dir = dirArg ? resolve(dirArg) : DEFAULT_DIR;

  console.log(`reading curricula from ${dir}`);
  const result = await loadCurriculumDirectory(dir);

  switch (command) {
    case 'lint': {
      printIssues(result);
      if (!result.ok) process.exit(1);
      console.log('all curricula valid');
      break;
    }

    case 'compile': {
      printIssues(result);
      if (!result.ok) process.exit(1);

      await mkdir(DEFAULT_OUT, { recursive: true });
      for (const curriculum of result.curricula) {
        const name = curriculum.file.replace(/\.(yaml|yml)$/, '.json');
        await writeFile(
          join(DEFAULT_OUT, name),
          JSON.stringify(
            {
              spec: curriculum.spec,
              deliverability: Object.fromEntries(curriculum.deliverability),
            },
            null,
            2,
          ),
          'utf8',
        );
      }
      console.log(`compiled ${result.curricula.length} file(s) to ${DEFAULT_OUT}`);
      break;
    }

    case 'report': {
      printIssues(result);
      console.log('');
      console.log('═'.repeat(78));
      console.log('  REMOTE DELIVERABILITY ANALYSIS');
      console.log('═'.repeat(78));

      for (const curriculum of result.curricula) {
        for (const [programSlug, report] of curriculum.deliverability) {
          const program = curriculum.spec.programs.find((p) => p.slug === programSlug);
          console.log('');
          console.log(`  ${program?.name ?? programSlug}`);
          console.log(`  ${curriculum.spec.institution.name}`);
          console.log('  ' + '─'.repeat(74));
          console.log(
            `  Total:            ${report.totalCredits.toFixed(0)} credits, ` +
              `${report.totalHours.toFixed(0)} notional hours`,
          );
          console.log(`  Fully remote:     ${report.fullyRemoteCredits.toFixed(1)} credits`);
          console.log(`  Hybrid (remote):  ${report.partiallyRemoteCredits.toFixed(1)} credits`);
          console.log(`  In person only:   ${report.inPersonCredits.toFixed(1)} credits`);
          console.log('');
          console.log(
            `  ▶ DELIVERABLE REMOTELY: ${(report.remoteDeliverableFraction * 100).toFixed(1)}%`,
          );
          console.log('');
          console.log('  Hours by delivery mode:');
          for (const [mode, hours] of Object.entries(report.byMode)) {
            if (hours === 0) continue;
            const pct = report.totalHours > 0 ? (hours / report.totalHours) * 100 : 0;
            console.log(
              `    ${mode.padEnd(20)} ${hours.toFixed(0).padStart(6)}h  ${pct.toFixed(1)}%`,
            );
          }

          const phases = curriculum.phases.get(programSlug) ?? [];
          if (phases.length > 1) {
            console.log('');
            console.log('  By phase of study — the aggregate above hides the distribution:');
            for (const phase of phases) {
              const bar = '█'.repeat(Math.round(phase.remoteFraction * 30)).padEnd(30, '·');
              console.log(
                `    ${phase.label.padEnd(28)} ${bar} ` +
                  `${(phase.remoteFraction * 100).toFixed(0).padStart(3)}%  ` +
                  `(${phase.credits.toFixed(0)} cr, years ${phase.years[0]}-${phase.years[phase.years.length - 1]})`,
              );
            }
          }

          if (report.blockingOutcomes.length > 0) {
            console.log('');
            console.log('  Largest outcomes requiring physical presence:');
            for (const blocking of report.blockingOutcomes.slice(0, 6)) {
              console.log(
                `    ${blocking.hours.toFixed(0).padStart(5)}h  [${blocking.unitCode}] ` +
                  `${blocking.statement.slice(0, 62)}`,
              );
            }
          }
        }
      }
      console.log('');
      console.log('═'.repeat(78));
      if (!result.ok) process.exit(1);
      break;
    }

    default:
      console.error(`unknown command '${command}'. Use: lint | compile | report`);
      process.exit(1);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack : error);
  process.exit(1);
});
