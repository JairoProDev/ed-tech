# 006 — Remote deliverability is classified per learning outcome

**Status:** accepted · extends the founding blueprint

## Context

The founding question was: why can't someone study most of a medical degree
online? The answer is not "they can't". It is that **nobody has done the work of
separating what genuinely requires physical presence from what merely inherits it
by tradition**, so institutions default to assuming the answer is zero.

## Decision

Every learning outcome carries:

- a `deliveryMode` from a five-value taxonomy (`remote_async`, `remote_sync`,
  `remote_simulated`, `in_person_facility`, `in_person_clinical`);
- an `assessment` requirement, independent of delivery mode, because something
  can be taught remotely and still require proctored or directly observed
  assessment;
- a **mandatory written rationale**, minimum 20 characters, enforced by both the
  curriculum linter and a database check constraint.

Deliverability is computed by weighting **notional learning hours**, not credit
counts. A 6-credit unit that is 80% theory and 20% laboratory is 80% deliverable;
classifying it as "hybrid, therefore excluded" understates what is achievable and
is the mistake most institutions make when they consider the question at all.

## The rationale field is the point

It is what an accreditor reads first, and it converts a percentage from a
marketing claim into a measurement. CI additionally rejects any outcome
classified as remotely deliverable whose own statement contains a physical verb
(`suture`, `palpate`, `dissect`, `intubate`, …). A single instance of that, found
by a journalist or a regulator, would cost more than the entire remote-delivery
claim is worth.

## Result

For the seven-year Peruvian medical degree: **43.2% overall**, but **83% of the
pre-clinical phase** and **0% of the internship**.

The aggregate is the less useful number. The distribution is the finding: a
learner can complete most of three years before ever needing a hospital
placement, and clinical placement capacity is the bottleneck that caps medical
school enrolment in every country.

## What would make this wrong

If simulation fidelity improved to where a procedural skill could be certified
remotely — high-fidelity haptics for suturing, say — the taxonomy would need to
move outcomes between categories. That is a data change, not an architectural
one, which is exactly why the classification lives in YAML rather than in code.
