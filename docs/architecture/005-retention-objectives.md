# 005 — The scheduler optimises for three distinct objectives

**Status:** accepted · extends the founding blueprint

## Context

Spaced repetition systems optimise something. Anki optimises constant retention
forever. Duolingo optimises engagement. Neither matches what a learner wants,
which depends entirely on **why** they are studying — and treating that as one
fixed policy is the mistake every competitor makes by not noticing it is a
decision at all.

## Decision

`targetRetention` takes an explicit objective:

| Objective     | For                             | Behaviour                                                                                                        |
| ------------- | ------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `exam_peak`   | Admission exams                 | Drive recall to a peak on one specific date. Let low-yield material decay and spend the time on high-yield gaps. |
| `durable`     | Degrees, professional licensure | Uniformly high retention, longer intervals. Never abandon anything, regardless of exam weight.                   |
| `progression` | School years                    | High enough to support next year's material, and no higher.                                                      |

Two adjustments apply across all objectives:

- **Structural weight.** A concept with many dependents is retained more
  strongly. Forgetting a leaf costs you that leaf; forgetting a foundation
  silently corrupts everything built on it while the learner keeps "passing"
  later material.
- **Safety-critical floor.** Drug dosages and contraindications never decay,
  whatever the arithmetic says.

## Why this matters more than it looks

Using `exam_peak` for a medical curriculum would produce doctors who peaked on
exam day and forgot pharmacology by residency. That is precisely the failure mode
of the education system we are trying to replace, and reproducing it in software
would be unforgivable.

**The curriculum linter rejects a degree using `exam_peak` as an error**, not a
warning.

## What would make this wrong

If data showed learners on `durable` schedules abandoning the product because the
review load felt unrewarding, the objective would need a motivation-aware
variant. That is an argument for a fourth objective, not for collapsing the
three.
