# 004 — Answer-key containment is structural, not procedural

**Status:** accepted

## Context

An item bank whose answers have leaked is worthless, and a credential built on a
leaked bank is a fraud. The leak will not be malicious; it will be someone adding
a field to a query six months from now and not knowing.

## Decision

Make the mistake impossible to express, through four independent mechanisms:

1. **`SafeItem` is a branded type** that structurally lacks the dangerous fields.
   A hand-rolled object of the same shape is rejected by the compiler — exactly
   how a "sanitised" literal would otherwise slip through structural typing. The
   brand is type-level only, so it has no runtime footprint and never reaches the
   wire.

2. **One blessed constructor.** `toSafeItem` explicitly destructures the
   sensitive fields away and assigns the remainder to a type that omits them, so
   adding a new sensitive field to the source type without handling it is a
   **compile error**.

3. **A runtime scan at the serialisation boundary.** `assertNoAnswerLeak` walks
   every outbound payload, covering the snake_case names raw SQL produces. It
   fails loudly rather than silently stripping, because a silent strip hides the
   bug somewhere nobody is watching.

4. **A CI grep** over API routes for direct answer-key references.

Breaking containment requires deliberately defeating all four, in code review.

## Consequences

The tree walk costs something per response. It is worth it.

The tutor receives a `TutorContext` containing a `SafeItem`, so it cannot see the
key by construction. This is not only leak control: the evidence indicates
unrestricted AI assistance actively harms unassisted learning, so a tutor that
can see the answer is also a worse tutor.

## What would make this wrong

Nothing yet identified. The cost is low and the failure it prevents is total.
