# 002 — The evidence ledger is append-only, enforced by the database

**Status:** accepted

## Context

Everything Diveredu sells is derived from the `responses` table: the credential,
the adaptive path, the creator payout, the institutional analytics. If that log
is trustworthy, all of it is. If it is corrupt, we have nothing to sell **and no
way to know that we have nothing to sell.**

## Decision

`UPDATE` and `DELETE` on `responses` and `audit_log` are rejected by database
trigger. Corrections are new rows that supersede old ones.

Related immutability, enforced the same way:

- **Session integrity tier** cannot change after creation. Retroactively
  promoting practice evidence to proctored would be the cheapest possible
  credential forgery.
- **Issued credentials** are sealed: measurement, decay model and signature are
  immutable, while revalidation and revocation remain possible.
- **The session item queue** cannot be rewritten, so a response cannot be
  retrospectively attached to a different item.

## Why the database and not the application

A rule enforced by convention is a rule that will be broken — by an ORM bug, a
migration, or a support engineer "fixing" a learner's history at 2am. The
database is the last layer everything passes through.

Kysely's types also mark these columns `never` on update, so the mistake does not
compile. That is the guard rail; the trigger is the guarantee.

## Consequences

The table grows monotonically and is partitioned by month from day one.
Retrofitting partitioning onto a live multi-billion-row table means either
extended downtime or a dual-write migration measured in weeks.

Derived state (`mastery_states`, `ability_estimates`) is a mutable cache that can
always be rebuilt by replaying the ledger. That is precisely why the ledger must
be immutable and the cache need not be.

All 16 invariants are verified against a real PostgreSQL in CI.

## What would make this wrong

A legal right-to-erasure request that cannot be satisfied by pseudonymisation
would conflict with strict append-only storage. The mitigation is that the ledger
stores a user id and no personal data, so erasure is satisfied by destroying the
identity mapping rather than the evidence rows.
