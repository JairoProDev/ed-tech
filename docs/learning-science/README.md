# The evidence base

Every pedagogical decision in this platform traces to a named finding with an
effect size and, where they exist, its **moderators**. A principle applied
outside the conditions where it was demonstrated is not evidence-based practice;
it is cargo cult.

This document is the contract between the research and the code. Each row names
the module that implements it, and each module's header comment names the row.

---

## What we deliberately DO NOT build

Two things look obvious and are wrong. Getting these wrong would be worse than
building nothing, because both are actively harmful and both are what a
"personalised, gamified" platform is expected to ship.

### 1. Learning-styles matching (VARK, visual/auditory/kinaesthetic)

**The meshing hypothesis is a neuromyth.** A 2024 meta-analysis of 21 eligible
studies (101 effect sizes, 1,712 participants) applying rigorous criteria —
reliable style classification, random assignment to matched vs mismatched
instruction, outcome measurement — found overall effect sizes very low and
non-significant. There is no replicable evidence that matching instruction to a
learner's preferred modality improves outcomes.

We therefore **never** ask a learner their "learning style" and never route
content by one. `personalization/` contains an explicit guard against it.

**What we do instead, which is legitimate:** match on _measured causal
effectiveness_. We know from randomised assignment which explanation actually
produced mastery gain for learners in a given prior-mastery stratum. That is an
empirical claim about an explanation, not a metaphysical claim about a learner.

### 2. Points-and-streaks gamification bolted onto learning

Gamification's measured effect is **positive on autonomy and relatedness, but
minimal on competence**. Meanwhile the overjustification effect is real:
introducing extrinsic reward for intrinsically motivated behaviour reduces
intrinsic motivation, because it shifts perceived causation from internal to
external.

Duolingo's streak works by **loss aversion** — a learner with a 180-day streak
is driven by not losing 180 days, not by wanting day 181. The documented failure
mode is that the streak becomes the goal and the learning becomes the obstacle:
users do the easiest possible lesson to keep it alive. That is a dark pattern.

`motivation/` implements streaks with grace periods, and explicitly refuses to
count a session toward a streak unless it carried real evidential weight — so
the cheapest path to preserving a streak is also a genuinely useful session.

---

## What we build, and why

| Principle                          | Effect                                                       | Moderators that matter                                      | Module                           |
| ---------------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------- | -------------------------------- |
| **Retrieval practice**             | g ≈ 0.50 vs re-reading; transfer d ≈ 0.4                     | Requires feedback to realise full benefit                   | `scheduling/` (v1)               |
| **Spacing**                        | Large, robust; power-law forgetting                          | Optimal gap scales with retention interval                  | `memory/fsrs` (v1)               |
| **Interleaving**                   | Improves discrimination and transfer                         | Feels worse to the learner than blocking; needs explanation | `scheduling/item-selection` (v1) |
| **Desirable difficulty**           | Peak learning near ~85% success                              | Below ~70% success motivation collapses                     | `scheduling/` (v1)               |
| **Pretesting / prequestioning**    | Positive **only if** correct answers follow                  | Without feedback it is wasted effort                        | `pedagogy/pretesting`            |
| **Worked examples → fading**       | Large for novices                                            | **Reverses for experts** (expertise reversal)               | `pedagogy/scaffolding`           |
| **Productive failure**             | g = 0.36; 0.37–0.58 at high fidelity                         | **Reverses for ages ~7–11 and for domain-general skills**   | `pedagogy/productive-failure`    |
| **Cognitive load management**      | Foundational                                                 | Element interactivity drives intrinsic load                 | `pedagogy/cognitive-load`        |
| **Self-explanation / elaboration** | Moderate, robust                                             | Requires prompting; free-form rarely spontaneous            | `pedagogy/elaboration`           |
| **Metacognitive calibration**      | Improves study allocation                                    | Learners are systematically overconfident                   | `pedagogy/calibration`           |
| **Self-determination theory**      | Autonomy + competence + relatedness drive durable motivation | Extrinsic reward can _undermine_                            | `motivation/self-determination`  |
| **Flow**                           | Engagement peaks when challenge ≈ skill                      | Both boredom and anxiety are failure states                 | `motivation/flow`                |

---

## The three findings that most changed the design

### Expertise reversal is the strongest personalisation signal we have

Instructional support that helps a novice **harms** an expert: multiple elements
a novice must hold separately in working memory are one schema to an expert, and
the redundant guidance consumes capacity that could have gone to the problem.

Almost every platform gets this wrong by delivering the same explanation to
everyone forever. We already estimate per-concept mastery with a standard error,
so we can fade guidance _on measured evidence_ rather than on a course week
number. `pedagogy/scaffolding` selects worked example → partially faded →
independent problem from the learner's current mastery.

This is real personalisation and it is grounded, unlike learning styles.

### Productive failure reverses for children

Letting a learner struggle before instruction produces better conceptual
understanding and transfer (g = 0.36) — for **older learners on domain-specific
content**. For second to fifth graders, and for domain-general skills, effect
sizes favour direct instruction.

Since this platform serves primary school as well as medical school, applying
productive failure uniformly would actively harm the youngest users.
`pedagogy/productive-failure` takes learner age and concept type and refuses
where the evidence does not support it.

### Gamification helps autonomy and relatedness, not competence

So we do not use game mechanics to manufacture a feeling of competence. Competence
comes from the honest mastery signal, which we already have and which is credible
precisely because it is not inflated.

Game mechanics are used only where they measurably help: **autonomy** (genuine
choice over what and how to study) and **relatedness** (contribution, peer
explanation, shared progress).

---

## Sources

- [Meta-analysis of the learning styles matching hypothesis (Frontiers in Psychology, 2024)](https://www.frontiersin.org/journals/psychology/articles/10.3389/fpsyg.2024.1428732/full)
- [Sinha & Kapur, _When Problem Solving Followed by Instruction Works: Evidence for Productive Failure_ (Review of Educational Research, 2021)](https://journals.sagepub.com/doi/10.3102/00346543211019105)
- [Gamification enhances intrinsic motivation, autonomy and relatedness, but minimal impact on competency (ETR&D, 2024)](https://link.springer.com/article/10.1007/s11423-023-10337-7)
- [Overjustification effect](https://en.wikipedia.org/wiki/Overjustification_effect)
- [Expertise reversal effect and its instructional implications (Instructional Science)](https://link.springer.com/article/10.1007/s11251-009-9102-0)
- [Meta-analytic review of spacing and retrieval practice for mathematics learning (Educational Psychology Review, 2025)](https://link.springer.com/article/10.1007/s10648-025-10035-1)
- [Spaced retrieval practice across nine introductory STEM courses (IJ STEM Education, 2024)](https://link.springer.com/article/10.1186/s40594-024-00468-5)
- [Retrieval practice in the health professions: state-of-the-art review (2025)](https://pmc.ncbi.nlm.nih.gov/articles/PMC12292765/)
- [The psychology of streak design without shame (UX Magazine)](https://uxmag.com/articles/the-psychology-of-hot-streak-game-design-how-to-keep-players-coming-back-every-day-without-shame)
