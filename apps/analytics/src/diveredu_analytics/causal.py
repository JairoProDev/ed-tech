"""Causal value-added estimation for explanations.

This is the job that decides what creators get paid, so it is written to be
conservative and auditable rather than clever.

THE ESTIMAND
For each explanation, the average treatment effect on mastery gain, estimated
ONLY from learners randomly assigned to it, stratified by prior mastery.
Everything outside the random arm is discarded — a learner who chose an
explanation tells us about the learner, not the explanation.

WHY WE PAY ON THE LOWER BOUND
The payout multiplier uses the point estimate minus one standard error. That
occasionally underpays a genuinely excellent creator whose sample is still thin.
We accept that, because paying out on noise turns the causal bonus into a
lottery, and a lottery cannot signal quality — which is the only thing the bonus
exists to do.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

import numpy as np
from numpy.typing import NDArray

Stratum = Literal["low", "mid", "high"]

# The strata, as a value rather than only a type, so that callers crossing the
# JSON boundary can narrow arbitrary strings against a single source of truth
# instead of each writing its own list and drifting from it.
ALL_STRATA: tuple[Stratum, ...] = ("low", "mid", "high")

# Mirrors the TypeScript constants. Both must agree or the number a creator sees
# in their dashboard differs from the number that produced their payment.
MIN_SAMPLE_FOR_INFERENCE = 120
MIN_STRATUM_SAMPLE = 30


@dataclass(frozen=True, slots=True)
class Assignment:
    """One randomised exposure and its measured outcome."""

    user_id: str
    explanation_id: str
    stratum: Stratum
    arm: Literal["random", "chosen", "none"]
    # Mastery change in the 72h after exposure, measured on items the learner
    # had NOT previously seen. Using unseen items matters: measuring on seen
    # items would reward explanations that drill the specific questions rather
    # than teach the concept.
    outcome_delta: float | None


@dataclass(frozen=True, slots=True)
class StratumEffect:
    stratum: Stratum
    effect: float
    standard_error: float
    n_treated: int
    n_control: int


@dataclass(frozen=True, slots=True)
class ValueAddedEstimate:
    explanation_id: str
    value_added: float | None
    standard_error: float | None
    sample_size: int
    per_stratum: list[StratumEffect]
    # The bound we actually pay on.
    conservative_bound: float
    reason: str


def _welch_standard_error(treated: NDArray[np.float64], control: NDArray[np.float64]) -> float:
    """Standard error of a difference in means without assuming equal variance.

    Welch rather than pooled: treated and control groups routinely have
    different variances here, because an explanation that helps some learners a
    lot and others not at all produces a wider spread than the baseline.
    """
    if treated.size < 2 or control.size < 2:
        return float("inf")
    var_t = float(np.var(treated, ddof=1))
    var_c = float(np.var(control, ddof=1))
    return float(np.sqrt(var_t / treated.size + var_c / control.size))


def estimate_value_added(
    explanation_id: str,
    assignments: list[Assignment],
    baseline_by_stratum: dict[Stratum, NDArray[np.float64]],
) -> ValueAddedEstimate:
    """Estimate the causal effect of one explanation.

    Args:
        assignments: every assignment for this explanation. Non-random arms are
            filtered here rather than by the caller, so a caller who forgets
            cannot accidentally introduce selection bias.
        baseline_by_stratum: outcome deltas for learners in the same stratum who
            were randomly assigned to a DIFFERENT explanation of the same
            concept. This is the counterfactual.
    """
    random_arm = [a for a in assignments if a.arm == "random" and a.outcome_delta is not None]

    if len(random_arm) < MIN_SAMPLE_FOR_INFERENCE:
        return ValueAddedEstimate(
            explanation_id=explanation_id,
            value_added=None,
            standard_error=None,
            sample_size=len(random_arm),
            per_stratum=[],
            conservative_bound=0.0,
            reason=(
                f"insufficient sample: {len(random_arm)} of {MIN_SAMPLE_FOR_INFERENCE} "
                "randomised assignments with a measured outcome"
            ),
        )

    grouped: dict[Stratum, list[float]] = {"low": [], "mid": [], "high": []}
    for a in random_arm:
        assert a.outcome_delta is not None
        grouped[a.stratum].append(a.outcome_delta)

    effects: list[StratumEffect] = []
    for stratum, deltas in grouped.items():
        if len(deltas) < MIN_STRATUM_SAMPLE:
            continue
        control = baseline_by_stratum.get(stratum)
        if control is None or control.size < MIN_STRATUM_SAMPLE:
            continue

        treated = np.asarray(deltas, dtype=np.float64)
        effect = float(treated.mean() - control.mean())
        se = _welch_standard_error(treated, control)

        effects.append(
            StratumEffect(
                stratum=stratum,
                effect=effect,
                standard_error=se,
                n_treated=treated.size,
                n_control=int(control.size),
            )
        )

    if not effects:
        return ValueAddedEstimate(
            explanation_id=explanation_id,
            value_added=None,
            standard_error=None,
            sample_size=len(random_arm),
            per_stratum=[],
            conservative_bound=0.0,
            reason=(
                "no stratum reached the minimum sample with a valid counterfactual; "
                "the effect is not identified"
            ),
        )

    # Inverse-variance weighting: strata we measured more precisely count more.
    # Sample-size weighting would over-weight a large but noisy stratum.
    weights = np.array([1.0 / max(e.standard_error**2, 1e-12) for e in effects], dtype=np.float64)
    values = np.array([e.effect for e in effects], dtype=np.float64)

    if not np.isfinite(weights).all() or weights.sum() == 0:
        return ValueAddedEstimate(
            explanation_id=explanation_id,
            value_added=None,
            standard_error=None,
            sample_size=len(random_arm),
            per_stratum=effects,
            conservative_bound=0.0,
            reason="stratum standard errors are not finite; the effect is not identified",
        )

    pooled = float(np.sum(weights * values) / np.sum(weights))
    pooled_se = float(np.sqrt(1.0 / np.sum(weights)))

    return ValueAddedEstimate(
        explanation_id=explanation_id,
        value_added=pooled,
        standard_error=pooled_se,
        sample_size=len(random_arm),
        per_stratum=effects,
        conservative_bound=max(0.0, pooled - pooled_se),
        reason=(
            f"inverse-variance pooled across {len(effects)} strata from "
            f"{len(random_arm)} randomised assignments"
        ),
    )


@dataclass(frozen=True, slots=True)
class BalanceCheck:
    """Randomisation balance diagnostic.

    If assignment were truly random, prior mastery should be balanced across
    arms within each stratum. A large imbalance means the randomisation is
    broken — a seeding bug, a caching bug, a filter applied before assignment —
    and every causal estimate downstream is worthless until it is fixed.

    This runs before payouts. A failed balance check blocks the payout run
    rather than producing numbers nobody should act on.
    """

    stratum: Stratum
    standardised_difference: float
    balanced: bool
    n_treated: int
    n_control: int


# Standardised difference above which the arms are not comparable. 0.1 is the
# conventional threshold in the causal inference literature.
BALANCE_THRESHOLD = 0.1


def check_balance(
    treated_prior: dict[Stratum, NDArray[np.float64]],
    control_prior: dict[Stratum, NDArray[np.float64]],
) -> list[BalanceCheck]:
    """Standardised mean difference in prior mastery between arms."""
    checks: list[BalanceCheck] = []

    for stratum in ALL_STRATA:
        t = treated_prior.get(stratum)
        c = control_prior.get(stratum)
        if t is None or c is None or t.size < 2 or c.size < 2:
            continue

        pooled_sd = float(np.sqrt((np.var(t, ddof=1) + np.var(c, ddof=1)) / 2.0))
        smd = 0.0 if pooled_sd == 0 else float(abs(t.mean() - c.mean()) / pooled_sd)

        checks.append(
            BalanceCheck(
                stratum=stratum,
                standardised_difference=smd,
                balanced=smd <= BALANCE_THRESHOLD,
                n_treated=int(t.size),
                n_control=int(c.size),
            )
        )

    return checks
