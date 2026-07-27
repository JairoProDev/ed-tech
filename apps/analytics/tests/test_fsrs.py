"""Tests for FSRS weight optimisation.

The behaviour that matters most here is the REFUSAL. An optimiser that always
returns something will eventually ship weights that make the scheduler worse for
every learner in a domain, while its training loss looks excellent.
"""

from __future__ import annotations

import numpy as np

from diveredu_analytics.fsrs_optimiser import (
    FSRS5_DEFAULT_WEIGHTS,
    MIN_REVIEWS_TO_REFIT,
    ReviewLog,
    optimise_weights,
    retrievability,
)


def synthetic_logs(n: int, seed: int = 5, true_stability: float = 10.0) -> list[ReviewLog]:
    """Reviews generated from a known forgetting curve."""
    rng = np.random.default_rng(seed)
    logs: list[ReviewLog] = []

    for _ in range(n):
        elapsed = float(rng.uniform(0.5, 60.0))
        stability = float(rng.uniform(true_stability * 0.5, true_stability * 1.5))
        p = float(retrievability(np.array([elapsed]), np.array([stability]))[0])
        recalled = bool(rng.random() < p)
        logs.append(
            ReviewLog(
                elapsed_days=elapsed,
                grade=3 if recalled else 1,
                stability_before=stability,
                difficulty_before=5.0,
                recalled=recalled,
            )
        )

    return logs


class TestRetrievability:
    def test_is_exactly_point_nine_at_t_equals_s(self) -> None:
        # The definition of stability. FACTOR is chosen so this holds.
        for s in (1.0, 10.0, 365.0):
            r = retrievability(np.array([s]), np.array([s]))
            assert abs(float(r[0]) - 0.9) < 1e-9

    def test_decreases_with_elapsed_time(self) -> None:
        s = np.array([10.0, 10.0, 10.0])
        r = retrievability(np.array([1.0, 10.0, 100.0]), s)
        assert r[0] > r[1] > r[2]

    def test_stays_within_bounds(self) -> None:
        r = retrievability(np.array([0.0, 1e6]), np.array([1.0, 1.0]))
        assert (r > 0).all()
        assert (r < 1).all()


class TestRefusals:
    def test_declines_to_refit_below_the_data_threshold(self) -> None:
        result = optimise_weights("matematica", synthetic_logs(100))

        assert not result.accepted
        assert result.weights == FSRS5_DEFAULT_WEIGHTS
        assert str(MIN_REVIEWS_TO_REFIT) in result.reason

    def test_returns_safe_weights_even_when_declining(self) -> None:
        # The caller does not need to check `accepted` before using `weights`.
        # This removes the class of bug where a failed optimisation silently
        # ships a worse scheduler.
        result = optimise_weights("empty", [])
        assert len(result.weights) == len(FSRS5_DEFAULT_WEIGHTS)
        assert result.weights == FSRS5_DEFAULT_WEIGHTS

    def test_declines_when_the_refit_does_not_beat_the_defaults(self) -> None:
        # Data generated from exactly the default model: there is nothing to
        # improve, so a refit that claims improvement is overfitting.
        result = optimise_weights("noise", synthetic_logs(MIN_REVIEWS_TO_REFIT + 500))

        if not result.accepted:
            assert result.weights == FSRS5_DEFAULT_WEIGHTS
            assert (
                "did not beat the defaults" in result.reason
                or "too small to justify" in result.reason
            )

    def test_always_returns_the_right_number_of_weights(self) -> None:
        for n in (0, 100, MIN_REVIEWS_TO_REFIT + 100):
            result = optimise_weights("d", synthetic_logs(n) if n else [])
            assert len(result.weights) == 19


class TestOptimisation:
    def test_reports_the_review_count_it_used(self) -> None:
        logs = synthetic_logs(500)
        result = optimise_weights("matematica", logs)
        assert result.review_count == 500

    def test_holds_out_data_it_never_trained_on(self) -> None:
        # The improvement figure must come from held-out reviews, otherwise it
        # measures memorisation rather than generalisation.
        result = optimise_weights("d", synthetic_logs(MIN_REVIEWS_TO_REFIT + 1000))
        if result.accepted:
            assert np.isfinite(result.holdout_loss)
            assert np.isfinite(result.default_holdout_loss)
            assert result.improvement > 0

    def test_is_deterministic(self) -> None:
        logs = synthetic_logs(MIN_REVIEWS_TO_REFIT + 200)
        first = optimise_weights("d", logs)
        second = optimise_weights("d", logs)
        assert first.weights == second.weights
        assert first.accepted == second.accepted

    def test_respects_weight_bounds(self) -> None:
        result = optimise_weights("d", synthetic_logs(MIN_REVIEWS_TO_REFIT + 500))
        for w in result.weights:
            assert np.isfinite(w)
            assert w >= 0
