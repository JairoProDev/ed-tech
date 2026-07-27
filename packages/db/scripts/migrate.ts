/**
 * Migration runner.
 *
 * Hand-written SQL, applied in filename order, tracked in `schema_migrations`,
 * each file in its own transaction.
 *
 * We do not use a framework's migration generator. The schema contains
 * partitioning, triggers, generated columns and check constraints that no
 * generator produces correctly, and a generator that silently rewrites a trigger
 * guarding the evidence ledger is a far worse outcome than writing SQL by hand.
 *
 * Each file's checksum is recorded. Editing a migration that has already been
 * applied is refused: it is the most common way a team ends up with environments
 * that disagree about what the schema is.
 */

import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Client } = pg;

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

interface AppliedMigration {
  name: string;
  checksum: string;
}

async function main(): Promise<void> {
  const connectionString = process.env['DATABASE_URL'];
  if (!connectionString) {
    console.error('DATABASE_URL is not set');
    process.exit(1);
  }

  const reset = process.argv.includes('--reset');
  const dryRun = process.argv.includes('--dry-run');

  const client = new Client({ connectionString });
  await client.connect();

  try {
    if (reset) {
      if (process.env['NODE_ENV'] === 'production') {
        throw new Error('refusing to --reset in production');
      }
      console.warn('resetting schema (destructive)');
      await client.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    }

    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name        TEXT PRIMARY KEY,
        checksum    TEXT NOT NULL,
        applied_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
        duration_ms INTEGER NOT NULL
      )
    `);

    const { rows } = await client.query<AppliedMigration>(
      'SELECT name, checksum FROM schema_migrations',
    );
    const applied = new Map(rows.map((r) => [r.name, r.checksum]));

    const files = (await readdir(MIGRATIONS_DIR))
      .filter((f) => f.endsWith('.sql'))
      .sort();

    if (files.length === 0) {
      console.warn('no migration files found');
      return;
    }

    let pending = 0;

    for (const file of files) {
      const sqlText = await readFile(join(MIGRATIONS_DIR, file), 'utf8');
      const checksum = createHash('sha256').update(sqlText).digest('hex');
      const previous = applied.get(file);

      if (previous !== undefined) {
        if (previous !== checksum) {
          throw new Error(
            `migration ${file} has been modified after being applied.\n` +
              `  recorded: ${previous}\n  current:  ${checksum}\n` +
              'Applied migrations are immutable. Add a new migration instead.',
          );
        }
        continue;
      }

      pending++;
      if (dryRun) {
        console.log(`would apply ${file}`);
        continue;
      }

      const started = Date.now();
      console.log(`applying ${file}`);

      // Each file manages its own BEGIN/COMMIT so that a migration needing
      // CREATE INDEX CONCURRENTLY can opt out of a surrounding transaction.
      try {
        await client.query(sqlText);
      } catch (error) {
        throw new Error(
          `migration ${file} failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }

      const duration = Date.now() - started;
      await client.query(
        'INSERT INTO schema_migrations (name, checksum, duration_ms) VALUES ($1, $2, $3)',
        [file, checksum, duration],
      );
      console.log(`  applied in ${duration}ms`);
    }

    if (pending === 0) {
      console.log(`schema is up to date (${files.length} migrations applied)`);
    } else if (!dryRun) {
      console.log(`applied ${pending} migration(s)`);
    }

    // Keep partitions ahead of the write head. A missing partition means every
    // insert into the ledger fails, which is a total outage of the core product.
    const { rows: partitions } = await client.query<{ partition_name: string; created: boolean }>(
      'SELECT * FROM ensure_response_partitions(6)',
    );
    const created = partitions.filter((p) => p.created);
    if (created.length > 0) {
      console.log(`created ${created.length} response partition(s)`);
    }
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
