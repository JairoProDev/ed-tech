/**
 * Regression test for a bug that only appeared in CI.
 *
 * The curricula directory was resolved against `process.cwd()`. Every local
 * invocation happens to run from the repo root, so it worked everywhere except
 * under `pnpm --filter @diveredu/db run import`, which sets the working
 * directory to the package — and there the import died with ENOENT on a path
 * that appears in no configuration file.
 *
 * These assertions are cheap and they pin the property that actually matters:
 * the answer does not depend on where the process was started.
 */

import { existsSync } from 'node:fs';
import { chdir, cwd } from 'node:process';
import { afterEach, describe, expect, it } from 'vitest';
import { curriculaDir, generatedDir, repoRoot } from './repo-root.js';

const original = cwd();

afterEach(() => {
  chdir(original);
});

describe('repoRoot', () => {
  it('finds a directory containing the workspace marker', () => {
    expect(existsSync(`${repoRoot()}/pnpm-workspace.yaml`)).toBe(true);
  });

  it('returns the same answer from any working directory', () => {
    const fromHere = repoRoot();

    chdir('/tmp');
    expect(repoRoot()).toBe(fromHere);

    chdir(fromHere);
    expect(repoRoot()).toBe(fromHere);
  });
});

describe('curriculaDir', () => {
  it('points at a directory that exists', () => {
    // The importer refuses to run without it, so a wrong answer here is a
    // deploy-time failure rather than a warning.
    expect(existsSync(curriculaDir())).toBe(true);
  });

  it('does not move when the working directory does', () => {
    const expected = curriculaDir();
    chdir('/tmp');
    expect(curriculaDir()).toBe(expected);
  });

  it('resolves under the repository root', () => {
    expect(curriculaDir()).toBe(`${repoRoot()}/curricula`);
  });
});

describe('generatedDir', () => {
  it('is stable across working directories', () => {
    const expected = generatedDir();
    chdir('/tmp');
    expect(generatedDir()).toBe(expected);
  });
});
