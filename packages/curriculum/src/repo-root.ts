/**
 * Locating the repository root, independent of the working directory.
 *
 * The curricula live at the repo root, in one directory, shared by the linter,
 * the compiler and the database importer. Resolving that path against
 * `process.cwd()` works right up until something runs from a package directory
 * — which `pnpm --filter <pkg> run <script>` always does — and then fails with
 * ENOENT on a path nobody wrote down anywhere.
 *
 * Deriving it from this module's own location instead means the answer does not
 * depend on how the process was launched.
 */

import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Present at the root and nowhere else. */
const ROOT_MARKER = 'pnpm-workspace.yaml';

/**
 * Walk up from this file until the workspace marker appears.
 *
 * Throws rather than falling back to `cwd`. A silent fallback would restore
 * exactly the behaviour this function exists to remove, and the failure would
 * reappear as a confusing ENOENT somewhere else.
 */
export function repoRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));

  for (let depth = 0; depth < 20; depth++) {
    if (existsSync(join(dir, ROOT_MARKER))) return dir;

    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  throw new Error(
    `could not locate the repository root: no ${ROOT_MARKER} found above ` +
      fileURLToPath(import.meta.url),
  );
}

/** The one curricula directory, wherever the process was started from. */
export function curriculaDir(): string {
  return resolve(repoRoot(), 'curricula');
}

/** Where compiled curriculum artifacts are written. */
export function generatedDir(): string {
  return resolve(repoRoot(), 'packages/curriculum/generated');
}
