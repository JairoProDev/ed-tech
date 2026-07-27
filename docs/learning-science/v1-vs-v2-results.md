# v1 vs v2 — measured comparison

Reproduce with `pnpm run compare`.

Identical cohorts, identical item banks, identical opportunity budgets. The only
difference is the engine. Learning happens in the simulated world by fixed rules
neither engine controls, so neither can write its own report card.

---

## Results

### Secondary students, ages 13–17, generous budget

| Metric                        | v1    | v2    | Δ                    |
| ----------------------------- | ----- | ----- | -------------------- |
| Retained mastery (+30d)       | 0.194 | 0.210 | **+1.5%** (d = 0.10) |
| Final mastery                 | 0.304 | 0.333 | +2.9%                |
| Concepts mastered per learner | 3.5   | 5.4   | **+54%**             |
| Opportunities per mastery     | 82.6  | 65.2  | **−21%**             |
| Learners who quit early       | 161   | 73    | **−55%**             |

### Primary children, ages 8–11 — the moderator population

| Metric                        | v1    | v2    | Δ                     |
| ----------------------------- | ----- | ----- | --------------------- |
| Retained mastery (+30d)       | 0.194 | 0.188 | **−0.6%** (d = −0.04) |
| Final mastery                 | 0.304 | 0.307 | +0.3%                 |
| Concepts mastered per learner | 3.5   | 4.6   | +31%                  |
| Opportunities per mastery     | 82.6  | 76.4  | −8%                   |
| Learners who quit early       | 161   | 80    | **−50%**              |

### Adult learners, tight budget

| Metric                  | v1    | v2    | Δ                    |
| ----------------------- | ----- | ----- | -------------------- |
| Retained mastery (+60d) | 0.110 | 0.129 | **+1.9%** (d = 0.13) |
| Final mastery           | 0.188 | 0.217 | +2.9%                |
| Learners who quit early | 103   | 36    | **−65%**             |

---

## What this actually says

### The headline effect is small. The secondary effects are large.

Retained mastery moves by d = 0.10–0.13, which is a **small effect**. It would be
easy to lead with "+54% concepts mastered" and bury that; the honest reading is
the other way round.

The reason the retention effect is small is structural and worth understanding:
retention is dominated by FSRS stability, and **both arms use the same memory
model**. v2 does not make a given practice opportunity dramatically more potent.

What v2 does is **stop losing people**. Abandonment falls by 50–65% across every
scenario. That is where the concepts-mastered gain comes from — not from each
opportunity teaching more, but from learners still being there to use them.

For a platform whose thesis is that people can complete years of study, "half as
many learners quit" is arguably the more important number. But it is a different
claim from "our engine teaches better", and the two should not be blurred.

### The children scenario shows the moderator working, and costing us

v2 is **not better** for 8–11 year olds on retained mastery (d = −0.04, i.e.
nothing). This is the expected consequence of a decision we made deliberately:
`productive-failure.ts` refuses to apply problem-solving-before-instruction to
this age group, because the meta-analytic evidence says it reverses there.

So v2 forgoes the productive-failure transfer bonus for children, and the
retention benefit disappears with it. The scaffolding and flow-management
mechanisms still halve abandonment, which is why concepts mastered still rises
by 31%.

**This is the harness working correctly.** An engine that showed gains
everywhere would be evidence that the moderator was not implemented, or that the
simulation was rigged to flatter it.

### One number in the table is unreliable

"Opportunities per mastery" for the adult tight-budget scenario reads
2026.8 → 468.0. Almost no learner in that arm reached the 0.8 mastery threshold
on a 120-opportunity budget, so the denominator is tiny and the ratio is noise.
It should not be quoted.

---

## What this does not show

Simulated learners learn according to rules we wrote, and those rules encode our
beliefs about how learning works — including the expertise-reversal penalty and
the productive-failure moderator. The harness tests whether the engine
**exploits the learning model well**. It cannot test whether the model is
**true**.

Specifically, this is not evidence that:

- real learners retain more,
- real abandonment falls,
- the effect sizes borrowed from the literature transfer to this population,
- or that any of it survives contact with learners who are tired, bored, or
  gaming the system.

Only a randomised trial against real outcomes establishes any of that. Nothing
here will be published as an efficacy claim.

---

## Decision

Ship v2. Three reasons, in order of confidence:

1. **Abandonment halves in every scenario tested.** This is the largest and most
   consistent effect and it does not depend on contested pedagogy — it comes
   from not serving people material that makes them quit.
2. **No scenario is made worse.** The children's case is neutral, not harmful,
   and it is neutral _because_ of a refusal we would want to keep regardless.
3. **The retention gain is small but positive** where the evidence predicts it
   should be, and absent where the evidence predicts it should be absent. That
   correspondence is weak evidence that the mechanisms are doing what they claim.
