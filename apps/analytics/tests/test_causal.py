"""Tests for causal value-added estimation.

This job decides what creators get paid, so the tests are weighted toward the
cases where it must REFUSE to produce a number.
"""

from __future__ import annotations

import numpy as np

from diveredu_analytics.causal import (
    BALANCE_THRESHOLD,
    MIN_SAMPLE_FOR_INFERENCE,
    MIN_STRATUM_SAMPLE,
    Assignment,
    check_balance,
    estimate_value_added,
)


def assignments(
    n: int,
    *,
    stratum: str = "mid",
    arm: str = "random",
    delta: float = 0.2,
) -> list[Assignment]:
    return [
        Assignment(
            user_id=f"u{i}",
            explanation_id="e1",
            stratum=stratum,  # type: ignore[arg-type]
            arm=arm,  # type: ignore[arg-type]
            outcome_delta=delta,
        )
        for i in range(n)
    ]


def baseline(n: int, value: float = 0.1, spread: float = 0.05) -> np.ndarray:
    rng = np.random.default_rng(7)
    return rng.normal(value, spread, n)


class TestRefusals:
    def test_refuses_below_the_sample_threshold(self) -> None:
        result = estimate_value_added(
            "e1", assignments(MIN_SAMPLE_FOR_INFERENCE - 1), {"mid": baseline(200)}
        )
        assert result.value_added is None
        assert result.conservative_bound == 0.0
        assert "insufficient sample" in result.reason

    def test_discards_the_non_random_arm_entirely(self) -> None:
        # A learner who CHOSE an explanation tells us about the learner, not the
        # explanation. Including them is the selection bias this whole design
        # exists to avoid.
        chosen = assignments(500, arm="chosen")
        result = estimate_value_added("e1", chosen, {"mid": baseline(200)})
        assert result.value_added is None
        assert result.sample_size == 0

    def test_ignores_assignments_with_no_measured_outcome(self) -> None:
        pending = [Assignment("u", "e1", "mid", "random", None) for _ in range(500)]
        result = estimate_value_added("e1", pending, {"mid": baseline(200)})
        assert result.value_added is None

    def test_refuses_without_a_counterfactual(self) -> None:
        result = estimate_value_added("e1", assignments(300), {})
        assert result.value_added is None
        assert "not identified" in result.reason

    def test_ignores_a_stratum_below_the_minimum(self) -> None:
        mixed = assignments(200, stratum="mid", delta=0.2) + assignments(
            MIN_STRATUM_SAMPLE - 1, stratum="high", delta=5.0
        )
        result = estimate_value_added("e1", mixed, {"mid": baseline(200), "high": baseline(200)})
        # The tiny high stratum with an absurd effect must not contribute.
        assert result.value_added is not None
        assert len(result.per_stratum) == 1
        assert result.per_stratum[0].stratum == "mid"


class TestEstimation:
    def test_estimates_a_positive_effect(self) -> None:
        result = estimate_value_added(
            "e1", assignments(300, delta=0.25), {"mid": baseline(300, 0.10)}
        )
        assert result.value_added is not None
        assert result.value_added > 0.1

    def test_estimates_a_negative_effect_without_flinching(self) -> None:
        # An explanation that makes people worse must report that.
        result = estimate_value_added(
            "e1", assignments(300, delta=0.02), {"mid": baseline(300, 0.20)}
        )
        assert result.value_added is not None
        assert result.value_added < 0

    def test_conservative_bound_is_never_negative(self) -> None:
        result = estimate_value_added(
            "e1", assignments(300, delta=0.0), {"mid": baseline(300, 0.5)}
        )
        assert result.conservative_bound == 0.0

    def test_conservative_bound_sits_below_the_point_estimate(self) -> None:
        # We pay on the lower bound. Occasionally underpays an excellent
        # creator; never pays out on noise.
        result = estimate_value_added(
            "e1", assignments(300, delta=0.3), {"mid": baseline(300, 0.1)}
        )
        assert result.value_added is not None
        assert result.conservative_bound < result.value_added

    def test_pools_strata_by_inverse_variance(self) -> None:
        rng = np.random.default_rng(11)
        precise = [
            Assignment(f"u{i}", "e1", "low", "random", float(v))
            for i, v in enumerate(rng.normal(0.30, 0.01, 150))
        ]
        noisy = [
            Assignment(f"v{i}", "e1", "high", "random", float(v))
            for i, v in enumerate(rng.normal(0.05, 0.40, 150))
        ]

        result = estimate_value_added(
            "e1",
            precise + noisy,
            {"low": baseline(150, 0.10, 0.01), "high": baseline(150, 0.10, 0.40)},
        )

        assert result.value_added is not None
        # Weighted toward the precisely-measured stratum (effect ~0.20), not the
        # midpoint of 0.20 and -0.05.
        assert result.value_added > 0.15


class TestBalance:
    def test_passes_a_balanced_randomisation(self) -> None:
        rng = np.random.default_rng(3)
        treated = {"mid": rng.normal(0.5, 0.1, 200)}
        control = {"mid": rng.normal(0.5, 0.1, 200)}

        checks = check_balance(treated, control)  # type: ignore[arg-type]
        assert len(checks) == 1
        assert checks[0].balanced

    def test_detects_broken_randomisation(self) -> None:
        # If prior mastery is imbalanced across arms, assignment is not random —
        # a seeding bug, a caching bug, a filter applied before assignment — and
        # every causal number downstream is meaningless.
        rng = np.random.default_rng(3)
        treated = {"mid": rng.normal(0.8, 0.1, 200)}
        control = {"mid": rng.normal(0.4, 0.1, 200)}

        checks = check_balance(treated, control)  # type: ignore[arg-type]
        assert not checks[0].balanced
        assert checks[0].standardised_difference > BALANCE_THRESHOLD

    def test_skips_strata_with_too_little_data(self) -> None:
        checks = check_balance(
            {"mid": np.array([0.5])},  # type: ignore[arg-type]
            {"mid": np.array([0.5])},  # type: ignore[arg-type]
        )
        assert checks == []
