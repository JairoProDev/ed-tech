# 003 — Kysely rather than an ORM

**Status:** accepted · supersedes the Prisma choice in the founding blueprint

## Context

The blueprint specified Prisma. Two properties of this schema make that the wrong
tool, and both are load-bearing rather than incidental.

## Decision

Use Kysely — a typed query builder — over hand-written SQL migrations.

## Rationale

1. **The ledger needs a composite primary key.** PostgreSQL requires the
   partition key to appear in every unique constraint, so `responses` is keyed on
   `(id, created_at)`. Prisma's model of a single scalar `@id` cannot express
   this, which forces raw SQL onto the single most important table in the system
   — exactly where type safety matters most.

2. **The workload is genuinely SQL-shaped.** IRT calibration pulls, cohort
   percentile ranks, window functions over the ledger, `LATERAL` joins for
   per-learner top-N concepts. Through an ORM these become either N+1 query
   storms or untyped raw escapes.

Migrations are hand-written because the schema contains partitioning, triggers
and check constraints that no generator produces correctly. A generator that
silently rewrites a trigger guarding the evidence ledger is a far worse outcome
than writing SQL by hand.

## Consequences

The `Database` interface in `packages/db/src/schema.ts` must be kept in sync with
the migrations manually. The migration runner checksums applied files and refuses
to run a modified one, which prevents the most common form of drift.

## What would make this wrong

If the team grew to include engineers unfamiliar with SQL, the ergonomic cost
would rise. It would still not justify losing type safety on the ledger.
