/**
 * Schema drift test.
 *
 * `schema.ts` claims to be the single source of truth for the shape the
 * application sees, kept honest against hand-written SQL migrations. That claim
 * is worth exactly as much as the thing that checks it. Without this test the
 * two drift the moment someone adds a migration and forgets the interface —
 * and the failure mode is not a type error, it is a runtime error on a query
 * that typechecked perfectly.
 *
 * This runs with no database. It parses the migration files and diffs table
 * names against the `Database` interface, which catches the common half of the
 * problem (a missing or extra table) in milliseconds on every commit. The other
 * half — column-level drift — is caught by `scripts/verify-invariants.sql`
 * against a real PostgreSQL in CI.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations', import.meta.url));
const SCHEMA_FILE = fileURLToPath(new URL('./schema.ts', import.meta.url));

function migrationSql(): string {
  return readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((f) => readFileSync(join(MIGRATIONS_DIR, f), 'utf8'))
    .join('\n');
}

/** SQL with line comments and block comments removed. */
function stripComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');
}

/** Tables created by the migrations, excluding partitions. */
function tablesInMigrations(): Set<string> {
  const sql = migrationSql();
  const tables = new Set<string>();

  const createTable = /CREATE TABLE (?:IF NOT EXISTS )?([a-z_][a-z0-9_]*)/gi;
  for (const match of sql.matchAll(createTable)) {
    const name = match[1];
    if (name) tables.add(name.toLowerCase());
  }

  // `responses` is RANGE-partitioned by month, so the migrations also create
  // `responses_YYYY_MM` children. Those are storage, not schema: the
  // application never names one, and Kysely must not have types for them or
  // autocomplete fills with a hundred monthly partitions.
  for (const name of [...tables]) {
    if (/^responses_\d{4}_\d{2}$/.test(name) || name === 'responses_default') {
      tables.delete(name);
    }
  }

  return tables;
}

/** Table keys declared on the `Database` interface. */
function tablesInSchema(): Set<string> {
  const source = readFileSync(SCHEMA_FILE, 'utf8');
  const start = source.indexOf('export interface Database {');
  expect(start).toBeGreaterThan(-1);

  const end = source.indexOf('\n}', start);
  const body = source.slice(start, end);

  const tables = new Set<string>();
  for (const match of body.matchAll(/^\s{2}([a-z_][a-z0-9_]*):/gm)) {
    const name = match[1];
    if (name) tables.add(name);
  }
  return tables;
}

describe('schema and migrations agree', () => {
  it('finds tables in both places at all', () => {
    // Guards the test itself. If either parser silently returns nothing, every
    // other assertion below passes vacuously and the drift check is decorative.
    expect(tablesInMigrations().size).toBeGreaterThan(20);
    expect(tablesInSchema().size).toBeGreaterThan(20);
  });

  it('declares every migrated table in the Database interface', () => {
    const missing = [...tablesInMigrations()].filter((t) => !tablesInSchema().has(t)).sort();

    expect(
      missing,
      `tables created by a migration but absent from schema.ts: ${missing.join(', ')}`,
    ).toEqual([]);
  });

  it('does not declare a table no migration creates', () => {
    // The more dangerous direction. A query against a table that exists only in
    // TypeScript typechecks and then fails at runtime, in production, on the
    // path nobody exercised locally.
    const extra = [...tablesInSchema()].filter((t) => !tablesInMigrations().has(t)).sort();

    expect(extra, `tables in schema.ts that no migration creates: ${extra.join(', ')}`).toEqual([]);
  });
});

describe('the evidence ledger is protected in SQL, not only in code', () => {
  const sql = migrationSql();

  it('rejects UPDATE and DELETE on responses with a trigger', () => {
    // The whole credential rests on the ledger being append-only. Application
    // discipline protects the paths we remembered; the trigger protects the
    // rest, including a psql session at three in the morning.
    expect(sql).toMatch(/CREATE TRIGGER responses_no_update/i);
    expect(sql).toMatch(/CREATE TRIGGER responses_no_delete/i);
  });

  it('partitions responses by range', () => {
    expect(sql).toMatch(/CREATE TABLE responses[\s\S]{0,4000}PARTITION BY RANGE \(created_at\)/i);
  });

  it('forbids generated items from being anything but quarantined', () => {
    // Belt and braces with the domain layer. An item that reached the table by
    // some path that skipped `validateGeneratedItem` would otherwise be
    // indistinguishable from a trusted one, and would move real mastery.
    expect(sql).toMatch(/items_generated_must_be_quarantined/i);
  });

  it('forbids structural graph changes from applying without a human', () => {
    expect(sql).toMatch(/graph_proposals_structural_needs_human/i);
  });

  it('has no learning-style column anywhere', () => {
    // The meshing hypothesis is a neuromyth. This assertion exists so that
    // adding such a column requires deleting a test that says why not.
    //
    // Comments are stripped first, because 0005 explains at length why the
    // column is absent — and a test that fails on its own documentation trains
    // people to weaken the test.
    expect(stripComments(sql)).not.toMatch(/learning_style|learner_style|modality_preference/i);
  });
});
