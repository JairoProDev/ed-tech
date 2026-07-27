"""Recovery tests for IRT calibration.

The question these answer: given a response matrix generated from KNOWN item
parameters, does the estimator recover them? If it cannot recover parameters it
generated itself, it certainly cannot recover them from real learners.
"""

from __future__ import annotations

import numpy as np
import pytest

from diveredu_analytics.irt import (
    MIN_RESPONSES_FOR_FULL_CALIBRATION,
    calibrate,
    flag_quality_issues,
    three_pl,
)


def simulate_responses(
    true_a: list[float],
    true_b: list[float],
    true_c: list[float],
    n_examinees: int,
    seed: int = 42,
    missing_rate: float = 0.0,
) -> tuple[np.ndarray, np.ndarray]:
    """Generate a response matrix from known parameters."""
    rng = np.random.default_rng(seed)
    theta = rng.standard_normal(n_examinees)

    n_items = len(true_a)
    responses = np.zeros((n_examinees, n_items), dtype=np.int8)
    observed = np.ones((n_examinees, n_items), dtype=bool)

    for j in range(n_items):
        p = three_pl(theta, true_a[j], true_b[j], true_c[j])
        responses[:, j] = (rng.random(n_examinees) < p).astype(np.int8)

    if missing_rate > 0:
        observed = rng.random((n_examinees, n_items)) > missing_rate

    return responses, observed


class TestParameterRecovery:
    def test_recovers_difficulty_across_the_range(self) -> None:
        true_b = [-2.0, -1.0, 0.0, 1.0, 2.0]
        true_a = [1.2] * 5
        true_c = [0.2] * 5

        responses, observed = simulate_responses(true_a, true_b, true_c, 3000)
        result = calibrate(responses, observed, [f"i{j}" for j in range(5)], options_per_item=5)

        estimated = [item.b for item in result.items]

        # Difficulty ordering must be preserved — this is the property the
        # adaptive selector depends on.
        assert estimated == sorted(estimated)

        for true_val, est in zip(true_b, estimated, strict=True):
            assert abs(est - true_val) < 0.6, f"b: expected ~{true_val}, got {est}"

    def test_recovers_discrimination_ordering(self) -> None:
        true_a = [0.5, 1.0, 2.0]
        true_b = [0.0] * 3
        true_c = [0.2] * 3

        responses, observed = simulate_responses(true_a, true_b, true_c, 4000)
        result = calibrate(responses, observed, ["low", "mid", "high"], options_per_item=5)

        by_id = {item.item_id: item for item in result.items}
        assert by_id["low"].a < by_id["high"].a

    def test_handles_a_sparse_response_matrix(self) -> None:
        # The real matrix is sparse: adaptive selection means each learner sees
        # a small subset. Treating unseen as incorrect would bias every item
        # toward "impossibly hard", so the observation mask must be honoured.
        true_a = [1.0, 1.5]
        true_b = [-0.5, 0.5]
        true_c = [0.2, 0.2]

        responses, observed = simulate_responses(true_a, true_b, true_c, 4000, missing_rate=0.7)
        result = calibrate(responses, observed, ["a", "b"], options_per_item=5)

        for item in result.items:
            assert np.isfinite(item.b)
            # Roughly 30% of 4000 examinees saw each item.
            assert 800 < item.calibrated_n < 1600

        assert result.items[0].b < result.items[1].b

    def test_holds_a_and_c_at_prior_below_the_identifiability_threshold(self) -> None:
        # With few responses, a and c are not identifiable. Estimating them
        # anyway produces confident nonsense.
        responses, observed = simulate_responses([1.5], [0.5], [0.2], 50)
        result = calibrate(responses, observed, ["thin"], options_per_item=5)

        item = result.items[0]
        assert item.calibrated_n < MIN_RESPONSES_FOR_FULL_CALIBRATION
        assert item.a == pytest.approx(1.0)
        assert item.c == pytest.approx(0.2)

    def test_estimates_a_and_c_above_the_threshold(self) -> None:
        responses, observed = simulate_responses([1.8], [0.0], [0.2], 3000)
        result = calibrate(responses, observed, ["rich"], options_per_item=5)

        item = result.items[0]
        assert item.calibrated_n >= MIN_RESPONSES_FOR_FULL_CALIBRATION
        assert item.a != pytest.approx(1.0)

    def test_does_not_underflow_on_a_long_response_vector(self) -> None:
        # A 200-item vector underflows float64 in product form, producing NaN
        # posteriors. The implementation must work in log space.
        n_items = 200
        responses, observed = simulate_responses(
            [1.0] * n_items, list(np.linspace(-2, 2, n_items)), [0.2] * n_items, 500
        )
        result = calibrate(
            responses, observed, [f"i{j}" for j in range(n_items)], options_per_item=5
        )

        for item in result.items:
            assert np.isfinite(item.b), "log-space arithmetic failed"

    def test_handles_an_item_nobody_saw(self) -> None:
        responses, observed = simulate_responses([1.0, 1.0], [0.0, 0.0], [0.2, 0.2], 500)
        observed[:, 1] = False

        result = calibrate(responses, observed, ["seen", "unseen"], options_per_item=5)

        unseen = result.items[1]
        assert unseen.calibrated_n == 0
        assert np.isfinite(unseen.b)

    def test_rejects_a_mismatched_matrix(self) -> None:
        with pytest.raises(ValueError):
            calibrate(
                np.zeros((10, 3), dtype=np.int8),
                np.ones((10, 2), dtype=bool),
                ["a", "b", "c"],
            )

    def test_rejects_mismatched_item_ids(self) -> None:
        with pytest.raises(ValueError):
            calibrate(
                np.zeros((10, 3), dtype=np.int8),
                np.ones((10, 3), dtype=bool),
                ["a", "b"],
            )


class TestQualityControl:
    def _result_with(self, a: float, n: int):  # type: ignore[no-untyped-def]
        responses, observed = simulate_responses([a], [0.0], [0.2], n)
        return calibrate(responses, observed, ["target"], options_per_item=5)

    def test_flags_a_miskeyed_item(self) -> None:
        # Negative point-biserial: stronger examinees answering "incorrectly".
        # The single most damaging content defect.
        result = self._result_with(1.0, 500)
        flags = flag_quality_issues(result, {"target": 0.5}, {"target": -0.25})

        assert len(flags) == 1
        assert flags[0].severity == "retire"
        assert "key is wrong" in flags[0].reason

    def test_flags_a_trivial_item(self) -> None:
        result = self._result_with(1.0, 500)
        flags = flag_quality_issues(result, {"target": 0.98}, {"target": 0.3})
        assert any("trivial" in f.reason for f in flags)

    def test_flags_an_impossible_item(self) -> None:
        result = self._result_with(1.0, 500)
        flags = flag_quality_issues(result, {"target": 0.05}, {"target": 0.3})
        assert any("ambiguous stem" in f.reason for f in flags)

    def test_does_not_judge_an_item_with_thin_data(self) -> None:
        result = self._result_with(1.0, 30)
        flags = flag_quality_issues(result, {"target": 0.99}, {"target": -0.5})
        assert flags == []

    def test_passes_a_healthy_item(self) -> None:
        result = self._result_with(1.4, 800)
        flags = flag_quality_issues(result, {"target": 0.6}, {"target": 0.4})
        assert not any(f.severity == "retire" for f in flags)
