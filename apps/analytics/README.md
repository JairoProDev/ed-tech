# Analytics

Batch psychometrics. Three jobs, one FastAPI service, deliberately outside the
Node process.

## Why a separate service

The three jobs here are CPU-bound, run for minutes, and hold matrices of
`n_examinees × n_items` floats in memory. Running them inside the web app's
request path would block the event loop and tie the API's memory ceiling to the
size of the item bank. They are also all *batch* jobs — nothing in a learner's
session waits on them.

The real-time counterparts live in `packages/domain`: Elo for item difficulty,
EAP for ability, the shipped FSRS weights. Those run in milliseconds on every
response. This service is the slow, precise half of each pair, and it is
allowed to be slow because nobody is waiting.

| Real time (`packages/domain`)  | Batch (here)                     |
| ------------------------------ | -------------------------------- |
| Elo difficulty update          | MMLE 3PL calibration             |
| — (no real-time equivalent)    | Causal value-added for payouts   |
| FSRS-5 default weights         | Per-domain refitted weights      |

## The three jobs

### `POST /v1/calibrate` — IRT calibration

Marginal maximum likelihood with EM, over a quadrature grid. Not joint maximum
likelihood, which is *inconsistent*: as the number of examinees grows, JML item
estimates do not converge to the truth, because each new examinee adds a new
nuisance parameter. MMLE integrates ability out instead.

Guards worth knowing about:

- `a` and `c` are held at their priors below
  `MIN_RESPONSES_FOR_FULL_CALIBRATION`. With thin data they are not
  identifiable, and estimating them anyway produces confident nonsense.
- The observation mask is honoured. The response matrix is sparse by
  construction — adaptive selection means each learner sees a small subset — and
  treating unseen as incorrect would bias every item toward "impossibly hard".
- All arithmetic is in log space. A 200-item response vector underflows float64
  in product form.

Returns quality flags alongside the parameters. A negative point-biserial
(stronger examinees answering "incorrectly") flags `retire`: it is the signature
of a wrong answer key, and the single most damaging content defect there is.

### `POST /v1/value-added` — causal effect of an explanation

This decides what creators get paid, so most of its behaviour is refusal.

- Only the randomly-assigned arm counts. A learner who *chose* an explanation
  tells us about the learner, not the explanation.
- Strata below `MIN_STRATUM_SAMPLE` are dropped rather than pooled.
- Effects are pooled across strata by inverse variance, so a precisely-measured
  stratum outweighs a noisy one.
- Payment is on `conservative_bound` — the estimate minus one standard error,
  floored at zero. This occasionally underpays an excellent creator and never
  pays out on noise.
- Randomisation balance is checked on **prior mastery**, not on outcome deltas.
  If prior mastery differs across arms, assignment is not random and every
  causal number downstream is meaningless.
- `balance_checked` is a separate field from `balance` being empty. "We did not
  look" and "we looked and it was fine" must never be reported identically, so a
  caller that omits `baseline_prior_by_stratum` gets `usable_for_payout: false`
  and a reason that says exactly why.

### `POST /v1/fsrs/optimise` — per-domain memory weights

The shipped FSRS-5 weights were fitted on roughly a billion public review logs.
That makes them a good prior and a poor final answer: memory for organic
chemistry mechanisms behaves differently from memory for Spanish orthography.

This refits them per domain and **refuses to return the refit** unless it beats
the defaults on held-out data by more than 0.5%. Three refusal paths — too few
reviews, no held-out improvement, improvement too small to justify churning
every learner's schedule — and all three return the defaults, so the caller
never has to check `accepted` before using `weights`. An optimiser that always
returns something is an optimiser that will eventually make the scheduler worse
while reporting success.

## Development

```bash
cd apps/analytics
python -m venv .venv && .venv/bin/pip install -e '.[dev]'

.venv/bin/ruff check src tests
.venv/bin/mypy src
.venv/bin/pytest tests

.venv/bin/python -m diveredu_analytics.app   # serve on :8000
```

`ANALYTICS_HOST` and `ANALYTICS_PORT` override the bind address.
