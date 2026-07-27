# 001 — The domain engine performs no I/O

**Status:** accepted

## Context

The learning engine — psychometrics, memory model, scheduling, integrity, causal
attribution — is the asset. Everything else is interface.

## Decision

`@diveredu/domain` contains only pure functions over plain data. No database, no
network, no filesystem, and no clock reads: time is always injected as a
parameter.

## Consequences

Three properties follow, all load-bearing rather than aesthetic:

1. **It runs identically on server and client.** This is what makes genuine
   offline practice possible rather than a degraded cache. In the markets this is
   built for, an intermittent connection is the normal case, not the exception.

2. **It is exhaustively testable.** Property-based tests assert invariants
   (monotonicity, boundedness, determinism) across generated inputs. 284 tests at
   90% statement coverage, with no mocking infrastructure at all.

3. **It is auditable.** A regulator, a partner university, or a creator disputing
   a payout can read the exact arithmetic that produced a number. An adaptive
   system that cannot explain its choices is unauditable, and an unauditable
   system cannot be trusted with a credential.

The cost is real: services must load state, call pure functions, then persist
results. That is more code than letting the engine reach for a database, and the
cost is accepted.

## What would make this wrong

If the engine needed data-dependent decisions mid-computation that could not be
pre-loaded — item selection requiring an unbatchable semantic vector search, say
— the pure core would force either an awkward callback interface or wasteful
over-fetching. So far every such need has been satisfiable by loading a bounded
working set up front.
