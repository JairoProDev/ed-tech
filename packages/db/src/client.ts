/**
 * Database client.
 *
 * One pool per process, created lazily. Two operational details that matter
 * more than they look:
 *
 *   · `parseInt8` is deliberately NOT enabled. `pg` returns BIGINT as a string
 *     by default, and that is correct: `xp_total`, `exposure_count` and every
 *     money column in minor units can exceed 2^53. Silently coercing them to
 *     JavaScript numbers would corrupt payouts at a scale where nobody notices
 *     until an auditor does.
 *
 *   · NUMERIC also stays a string, for the same reason. Credits and currency are
 *     converted explicitly at the boundary where their precision is known.
 */

import { Kysely, PostgresDialect, sql, type LogEvent } from 'kysely';
import pg from 'pg';
import type { Database } from './schema.js';

const { Pool, types } = pg;

// TIMESTAMPTZ -> Date is the pg default and is what we want.
// DATE (OID 1082) -> keep as a plain string; a bare calendar date has no
// timezone, and letting pg build a Date shifts it by the server offset.
types.setTypeParser(1082, (value) => value);

export type Db = Kysely<Database>;

let instance: Db | null = null;

export interface DbConfig {
  connectionString: string;
  /** Pool ceiling. Serverless runtimes need this low; long-lived servers do not. */
  maxConnections?: number;
  /** Emit slow-query logs above this threshold. */
  slowQueryMs?: number;
  ssl?: boolean;
}

export function createDb(config: DbConfig): Db {
  const pool = new Pool({
    connectionString: config.connectionString,
    max: config.maxConnections ?? 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ssl: config.ssl ? { rejectUnauthorized: true } : undefined,
    application_name: 'diveredu',
  });

  const slowQueryMs = config.slowQueryMs ?? 500;

  return new Kysely<Database>({
    dialect: new PostgresDialect({ pool }),
    log: (event: LogEvent) => {
      if (event.level === 'error') {
        console.error('[db] query failed', {
          sql: event.query.sql,
          durationMs: Math.round(event.queryDurationMillis),
          error: event.error,
        });
        return;
      }
      if (event.queryDurationMillis > slowQueryMs) {
        console.warn('[db] slow query', {
          sql: event.query.sql,
          durationMs: Math.round(event.queryDurationMillis),
        });
      }
    },
  });
}

export function getDb(): Db {
  if (instance) return instance;

  const connectionString = process.env['DATABASE_URL'];
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set');
  }

  instance = createDb({
    connectionString,
    maxConnections: process.env['DB_MAX_CONNECTIONS']
      ? Number(process.env['DB_MAX_CONNECTIONS'])
      : undefined,
    ssl: process.env['DB_SSL'] === 'true',
  });
  return instance;
}

export async function closeDb(): Promise<void> {
  if (instance) {
    await instance.destroy();
    instance = null;
  }
}

/**
 * Run a function inside a transaction with the acting user recorded.
 *
 * `diveredu.actor_id` is a session-local GUC read by audit triggers, so the
 * database itself knows who performed a privileged action rather than relying on
 * the application to remember to write it down.
 */
export async function withActor<T>(
  db: Db,
  actorId: string | null,
  fn: (trx: Db) => Promise<T>,
): Promise<T> {
  return db.transaction().execute(async (trx) => {
    await sql`SELECT set_config('diveredu.actor_id', ${actorId ?? ''}, true)`.execute(trx);
    return fn(trx as unknown as Db);
  });
}

export { sql } from 'kysely';
