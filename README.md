# Diveredu

**The learning verification layer.**

Educational content became free and infinite. Proof that someone learned it did
not. Diveredu builds that proof.

---

## The thesis in one paragraph

Every large industry eventually grows a trust layer that everyone ends up using:
Stripe for payments, Google for relevance, YouTube for video distribution.
Education has never had one. Every institution certifies in its own way and
nobody trusts anybody else's certificate — which is why 85% of employers say they
hire for skills while fewer than 1 in 700 new hires lacks a degree. The gap is
not willingness. It is verification infrastructure.

So we do not compete on explaining things. Explanation is now free and very good;
competing with it is suicide. We build **on top** of free explanation, and we
measure — verifiably, longitudinally, and resistant to fraud — what a specific
person actually knows, with what confidence, measured when, and with what
probability of remembering it today.

## The one thing that makes our credential different

Every credential in existence reports a measurement taken on one day and then
asserts it forever. A medical degree awarded in 2011 says exactly as much today
as it did the afternoon it was printed.

Ours reports two numbers:

```
mastery at issue    what was demonstrated, when, under what conditions,
                    and backed by how much evidence
retention today     the probability, computed now, that the holder can
                    still produce it
```

That second number does not exist anywhere else, and it is the entire product.

---

## What is actually built

This repository is a working system, not a specification. Every number below is
produced by code in this repo and reproduced in CI.

| Component                                                     | State                                          |
| ------------------------------------------------------------- | ---------------------------------------------- |
| `@diveredu/domain` — the learning engine                      | 404 tests, 92% statement coverage              |
| `@diveredu/contracts` — API contracts, answer-key containment | 32 tests                                       |
| `@diveredu/db` — schema, migrations, evidence ledger          | 23 invariants verified against real PostgreSQL |
| `@diveredu/curriculum` — YAML curricula and linter            | 15 tests, 3 curricula, 135 concepts            |
| `@diveredu/web` — the API and product surfaces                | 10 routes, 22 tests                            |
| `diveredu-analytics` — batch psychometrics (Python)           | 53 tests, 97% coverage, mypy strict            |
| Predictive validity harness                                   | Runs in CI, blocks merge on regression         |
| v1-vs-v2 engine comparison                                    | Runs in CI, reports per-population effect      |

```bash
pnpm install
pnpm run verify              # typecheck, lint, all unit tests
pnpm run eval                # predictive validity simulation
pnpm run compare             # v1 vs v2 learning-science engine
pnpm run curriculum:report   # remote deliverability analysis
```

To run against a database:

```bash
export DATABASE_URL=postgresql://...   # PostgreSQL 16 with pgvector
pnpm run db:migrate
pnpm run db:import
psql "$DATABASE_URL" -f packages/db/scripts/verify-invariants.sql
```

The batch psychometrics service is a separate runtime, because IRT calibration
holds an `n_examinees × n_items` matrix in memory for minutes and has no
business inside a request path:

```bash
cd apps/analytics
python -m venv .venv && .venv/bin/pip install -e '.[dev]'
.venv/bin/pytest tests
```

### The API

| Route                          | What it does                                                        |
| ------------------------------ | ------------------------------------------------------------------- |
| `POST /api/v1/sessions`        | Starts a session, returns the whole queue for offline use           |
| `POST /api/v1/responses`       | Records one graded response; the write everything else rests on     |
| `POST /api/v1/topics`          | "Teach me X" — routes, generates, or declines, and logs the demand  |
| `POST /api/v1/contributions`   | Any of eleven content kinds, through one quarantine-aware write     |
| `GET  /api/v1/contributions`   | A creator's work and its measured causal value-added                |
| `GET  /api/v1/discussions`     | A concept's thread, ranked by measured helpfulness before votes     |
| `POST /api/v1/discussions`     | Ask, answer, correct, or add an insight                             |
| `GET  /api/v1/learner-model`   | What we measured about how this person learns — and what we did not |
| `GET  /api/v1/graph/proposals` | The review queue for changes to the concept graph                   |
| `POST /api/v1/graph/decisions` | Approve, reject, or revert one, with the actor recorded             |
| `GET  /api/v1/demand`          | What learners asked for and did not get. The roadmap.               |

---

## How much of a medical degree can actually be delivered remotely?

Nobody had computed this, because nobody had done the work of separating what
genuinely requires a body in a room from what merely inherits that requirement by
tradition. Institutions default to assuming the answer is zero.

Every learning outcome in `curricula/pe-medicina-humana.yaml` carries an explicit
delivery classification and a written rationale, and CI rejects a classification
that contradicts its own statement. Running `pnpm run curriculum:report` on the
full seven-year Peruvian medical degree:

```
Total:            268 credits, 8175 notional hours

▶ DELIVERABLE REMOTELY: 43.2%

  Pre-clinical / foundational  █████████████████████████·····  83%  (128 cr, years 1-3)
  Clinical coursework          ███████████···················  37%  ( 80 cr, years 4-5)
  Internship / placement       ······························   0%  ( 60 cr, years 6-7)
```

**The aggregate is the less interesting number.** It is dominated by ~2,700 hours
of internship that are 0% remote and always will be. The distribution is the
finding: **a learner can complete most of three years before ever needing a
hospital placement**, and clinical placement capacity is the bottleneck that caps
medical school enrolment in every country on earth.

We will never claim to teach someone to palpate an abdomen, intubate a patient or
hold a scalpel. Those outcomes are classified `in_person_clinical`, the platform
awards nothing for them, and saying so plainly is what makes the other 43%
credible.

---

## Does the measurement actually work?

`pnpm run eval` generates learners with a known true ability hidden from the
engine, runs them through the production pipeline, and compares the forecast
against the score their true ability produces.

```
Light study, exam tomorrow    all forecasts withheld — coverage too thin
Moderate study, 30 days       r = 0.71,  MAE 8.3% of max,  coverage 70%
Heavy study, 90 days          r = 0.99,  MAE 6.1% of max,  coverage 78%
```

**Known limitation, stated rather than buried.** The point estimate carries a
systematic bias of about 6% of maximum score whose _sign_ depends on practice
volume: Bayesian Knowledge Tracing converges slowly early and saturates late, so
it underestimates a moderately-practised learner and overestimates a
heavily-practised one. The prediction interval is inflated to cover this, which
is why the interval is wide. That width is honest, not padding.

This validates the **estimator**, not the platform. It says the measurement
machinery is sound. It says nothing about whether anyone learns more here — only
a randomised trial against a real exam can establish that, and **no efficacy
claim will be published before one exists.**

---

## Architecture

```
packages/
  domain/       The engine. Pure functions, no I/O, no clock reads.
  contracts/    Zod schemas + the SafeItem type.
  db/           Schema, migrations, typed queries.
  curriculum/   YAML curriculum compiler and linter.
apps/
  web/          Next.js 15 — API routes and product surfaces.
curricula/      The curricula themselves. Data, not code.
```

### The domain package has no I/O, deliberately

It never touches a database, a network, or the clock — time is always injected.
Three consequences, all load-bearing:

1. It runs identically on the server and in the browser, which is what makes
   genuine offline practice possible rather than a degraded cache.
2. It is exhaustively testable, including property-based tests asserting
   invariants (monotonicity, boundedness, determinism) across generated inputs.
3. It is auditable. A regulator, a partner university, or a creator disputing a
   payout can read the exact arithmetic that produced a number.

### The concept graph is the scaling primitive

A concept is authored **once** and referenced by every curriculum that needs it.
A curriculum is a _view_ over the graph, never a copy.

`ecuaciones-cuadraticas` is authored in the UNSAAC admission file and referenced
by 4th-year secondary. A learner who studies with us from first secondary reaches
the university entrance exam with four years of calibrated mastery already
accumulated — the cold-start problem that kills every test-prep product simply
does not exist for them.

Adding a university is writing one YAML file.

### The evidence ledger is append-only, enforced by the database

Everything we sell is derived from the `responses` table: the credential, the
adaptive path, the creator payout, the institutional analytics. If that log is
trustworthy, all of it is. If it is corrupt, we have nothing to sell **and no way
to know**.

So `UPDATE` and `DELETE` are rejected by trigger, not by convention. Corrections
are new rows that supersede old ones. Session integrity tier is immutable after
creation — retroactively promoting practice evidence to proctored would be the
cheapest possible credential forgery. Issued credentials are sealed.

All 16 invariants are verified against a real PostgreSQL in CI.

### The answer key cannot reach the client

A rule enforced only by developer discipline is a rule that will be broken — not
maliciously, but by someone adding a field to a query six months from now. So the
mistake is made impossible to express:

- `SafeItem` structurally lacks the dangerous fields and carries a brand only its
  single blessed constructor can produce.
- That constructor destructures the sensitive fields away, so adding a new one to
  the source type without handling it is a **compile error**.
- A runtime scan at the serialisation boundary catches raw-SQL paths that never
  met the type system.
- CI greps API routes for direct answer-key references.

Four independent mechanisms. Breaking it requires deliberate effort in code
review.

### Creators are paid for causation, not attention

YouTube pays for views. We pay for learning, measured by permanent stratified
randomisation across the catalogue: when two explanations exist for a concept, a
fixed minority of traffic is randomly assigned within the learner's prior-mastery
stratum, and only that arm estimates causal effect.

We pay on the **conservative bound** — the measured effect minus one standard
error — so we pay only for effect we can actually distinguish from zero. This
occasionally underpays genuinely excellent creators whose sample is still thin.
That is accepted: paying out on noise turns the bonus into a lottery, and a
lottery cannot signal quality.

It cannot be gamed by marketing. Bring a million followers; if they do not learn,
the bonus does not pay.

### The scheduler optimises for _why_ you are studying

Anki optimises constant retention forever. Duolingo optimises engagement. Neither
matches what a learner wants, which depends entirely on their objective:

| Objective     | For                | Behaviour                                                          |
| ------------- | ------------------ | ------------------------------------------------------------------ |
| `exam_peak`   | Admission exams    | Peak recall on one specific morning. Let low-yield material decay. |
| `durable`     | Degrees, licensure | Uniformly high retention. Never abandon anything.                  |
| `progression` | School             | High enough to support next year's material, no higher.            |

Using `exam_peak` for a medical curriculum would produce doctors who peaked on
exam day and forgot pharmacology by residency — precisely the failure mode of the
system we are replacing. **The curriculum linter rejects it as an error.**

---

## What is deliberately not built

| Not building                                 | Why                                                                                                                                                                                                                             |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Course marketplace                           | Coursera+Udemy has 290M users and is shrinking. That business is over.                                                                                                                                                          |
| A chatbot that gives answers                 | The Chegg model. Lost $14B. Evidence says unrestricted AI _harms_ unassisted learning.                                                                                                                                          |
| Live classes                                 | Does not scale, not asynchronous, contradicts the entire product thesis.                                                                                                                                                        |
| Certificates without integrity verification  | A forgeable certificate destroys the whole asset.                                                                                                                                                                               |
| Content production at scale                  | Duolingo ships 20,500 course units a quarter with AI. Do not compete on supply.                                                                                                                                                 |
| Learning-style matching                      | The meshing hypothesis fails every controlled test. `assertNotStyleBased` enforces it.                                                                                                                                          |
| Points, streaks and leaderboards as the loop | Overjustification. Extrinsic rewards for something already interesting reduce the interest. Streaks exist, require real work to extend, accrue grace days that are never purchasable, and de-emphasise themselves past 60 days. |

---

## Documentation

- [`docs/architecture/`](docs/architecture/) — architecture decision records
- [`docs/research/`](docs/research/) — market analysis and the founding blueprint
- [`curricula/`](curricula/) — the curricula, readable as plain YAML

## Licence

Proprietary. All rights reserved.
