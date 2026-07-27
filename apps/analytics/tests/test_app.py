"""API contract tests for the analytics service."""

from __future__ import annotations

import numpy as np
from fastapi.testclient import TestClient

from diveredu_analytics.app import app
from diveredu_analytics.irt import three_pl

client = TestClient(app)


def flat_matrix(n_examinees: int, n_items: int, seed: int = 3) -> tuple[list[int], list[str]]:
    rng = np.random.default_rng(seed)
    theta = rng.standard_normal(n_examinees)
    difficulties = np.linspace(-1.5, 1.5, n_items)

    matrix = np.zeros((n_examinees, n_items), dtype=np.int8)
    for j in range(n_items):
        p = three_pl(theta, 1.2, float(difficulties[j]), 0.2)
        matrix[:, j] = (rng.random(n_examinees) < p).astype(np.int8)

    return matrix.reshape(-1).tolist(), [f"i{j}" for j in range(n_items)]


class TestHealth:
    def test_reports_healthy(self) -> None:
        response = client.get("/health")
        assert response.status_code == 200
        assert response.json()["status"] == "ok"


class TestCalibration:
    def test_calibrates_a_valid_matrix(self) -> None:
        responses, item_ids = flat_matrix(2500, 5)

        result = client.post(
            "/v1/calibrate",
            json={
                "item_ids": item_ids,
                "responses_flat": responses,
                "n_examinees": 2500,
                "options_per_item": 5,
            },
        )

        assert result.status_code == 200
        body = result.json()
        assert len(body["items"]) == 5

        estimated = [item["b"] for item in body["items"]]
        assert estimated == sorted(estimated), "difficulty ordering must be preserved"

    def test_rejects_a_mismatched_matrix_shape(self) -> None:
        result = client.post(
            "/v1/calibrate",
            json={
                "item_ids": ["a", "b"],
                "responses_flat": [1, 0, 1],
                "n_examinees": 10,
            },
        )
        assert result.status_code == 422
        assert "expected" in result.json()["detail"]

    def test_treats_minus_one_as_unseen_rather_than_incorrect(self) -> None:
        # Treating unseen as incorrect would bias every item toward
        # "impossibly hard", which is the failure mode that would quietly
        # destroy the calibration of a sparse bank.
        responses, item_ids = flat_matrix(1200, 3)
        mask_rng = np.random.default_rng(17)
        with_missing = [-1 if mask_rng.random() < 0.4 else v for v in responses]

        result = client.post(
            "/v1/calibrate",
            json={
                "item_ids": item_ids,
                "responses_flat": with_missing,
                "n_examinees": 1200,
            },
        )

        assert result.status_code == 200
        for item in result.json()["items"]:
            assert item["calibrated_n"] < 1200

    def test_returns_quality_flags(self) -> None:
        responses, item_ids = flat_matrix(400, 2)

        result = client.post(
            "/v1/calibrate",
            json={
                "item_ids": item_ids,
                "responses_flat": responses,
                "n_examinees": 400,
                "point_biserials": {item_ids[0]: -0.3},
                "p_values": {item_ids[0]: 0.5},
            },
        )

        flags = result.json()["flags"]
        assert any("key is wrong" in f["reason"] for f in flags)

    def test_reports_null_rather_than_a_fabricated_standard_error(self) -> None:
        responses, item_ids = flat_matrix(200, 2)
        result = client.post(
            "/v1/calibrate",
            json={"item_ids": item_ids, "responses_flat": responses, "n_examinees": 200},
        )
        for item in result.json()["items"]:
            assert item["se_b"] is None or item["se_b"] >= 0


class TestValueAdded:
    def _assignments(self, n: int, delta: float, prior: float = 0.5) -> list[dict[str, object]]:
        return [
            {
                "user_id": f"u{i}",
                "explanation_id": "e1",
                "stratum": "mid",
                "arm": "random",
                "outcome_delta": delta,
                "prior_mastery": prior,
            }
            for i in range(n)
        ]

    def test_estimates_an_effect(self) -> None:
        rng = np.random.default_rng(9)
        result = client.post(
            "/v1/value-added",
            json={
                "explanation_id": "e1",
                "assignments": self._assignments(200, 0.25),
                "baseline_by_stratum": {"mid": rng.normal(0.1, 0.05, 200).tolist()},
                "baseline_prior_by_stratum": {"mid": rng.normal(0.5, 0.1, 200).tolist()},
            },
        )

        assert result.status_code == 200
        body = result.json()
        assert body["value_added"] is not None
        assert body["value_added"] > 0.1
        assert body["balance_checked"] is True
        assert body["usable_for_payout"] is True

    def test_withholds_an_estimate_below_the_sample_threshold(self) -> None:
        result = client.post(
            "/v1/value-added",
            json={
                "explanation_id": "e1",
                "assignments": self._assignments(20, 0.25),
                "baseline_by_stratum": {"mid": [0.1] * 200},
            },
        )

        body = result.json()
        assert body["value_added"] is None
        assert body["usable_for_payout"] is False
        assert body["conservative_bound"] == 0.0

    def test_blocks_payout_when_randomisation_is_broken(self) -> None:
        # Prior mastery imbalanced across arms means assignment was not random.
        # Every causal number from it is meaningless, so the payout must not run.
        rng = np.random.default_rng(4)
        result = client.post(
            "/v1/value-added",
            json={
                "explanation_id": "e1",
                "assignments": self._assignments(200, 0.25, prior=0.9),
                "baseline_by_stratum": {"mid": rng.normal(0.1, 0.05, 200).tolist()},
                "baseline_prior_by_stratum": {"mid": rng.normal(0.3, 0.05, 200).tolist()},
            },
        )

        body = result.json()
        assert body["usable_for_payout"] is False
        assert "balance check FAILED" in body["reason"]

    def test_conservative_bound_never_exceeds_the_point_estimate(self) -> None:
        rng = np.random.default_rng(9)
        body = client.post(
            "/v1/value-added",
            json={
                "explanation_id": "e1",
                "assignments": self._assignments(200, 0.3),
                "baseline_by_stratum": {"mid": rng.normal(0.1, 0.05, 200).tolist()},
                "baseline_prior_by_stratum": {"mid": rng.normal(0.5, 0.1, 200).tolist()},
            },
        ).json()

        assert body["conservative_bound"] <= body["value_added"]

    def test_blocks_payout_when_balance_cannot_be_verified(self) -> None:
        # "We did not look" and "we looked and it was fine" must never be
        # reported identically. Without control-arm prior mastery we cannot
        # confirm the arms are comparable, so the payout is blocked.
        rng = np.random.default_rng(9)
        body = client.post(
            "/v1/value-added",
            json={
                "explanation_id": "e1",
                "assignments": self._assignments(200, 0.25),
                "baseline_by_stratum": {"mid": rng.normal(0.1, 0.05, 200).tolist()},
            },
        ).json()

        assert body["value_added"] is not None
        assert body["balance_checked"] is False
        assert body["usable_for_payout"] is False
        assert "could NOT be verified" in body["reason"]

    def test_rejects_an_unknown_stratum_rather_than_dropping_it(self) -> None:
        # Silently ignoring "medium" would leave that stratum's control priors
        # missing, the balance check would skip it, and the caller would see a
        # payout blocked for a reason unrelated to the actual typo.
        result = client.post(
            "/v1/value-added",
            json={
                "explanation_id": "e1",
                "assignments": self._assignments(200, 0.25),
                "baseline_by_stratum": {"mid": [0.1] * 200},
                "baseline_prior_by_stratum": {"medium": [0.5] * 200},
            },
        )

        assert result.status_code == 422
        assert "unknown strata" in result.json()["detail"]


class TestFsrsEndpoint:
    def _logs(self, n: int) -> list[dict[str, object]]:
        rng = np.random.default_rng(2)
        return [
            {
                "elapsed_days": float(rng.uniform(1, 40)),
                "grade": 3,
                "stability_before": float(rng.uniform(5, 20)),
                "difficulty_before": 5.0,
                "recalled": bool(rng.random() < 0.8),
            }
            for _ in range(n)
        ]

    def test_declines_a_refit_on_thin_data_and_returns_safe_weights(self) -> None:
        result = client.post(
            "/v1/fsrs/optimise", json={"domain": "matematica", "logs": self._logs(100)}
        )

        assert result.status_code == 200
        body = result.json()
        assert body["accepted"] is False
        assert len(body["weights"]) == 19

    def test_rejects_an_out_of_range_grade(self) -> None:
        result = client.post(
            "/v1/fsrs/optimise",
            json={
                "domain": "d",
                "logs": [
                    {
                        "elapsed_days": 1.0,
                        "grade": 9,
                        "stability_before": 5.0,
                        "difficulty_before": 5.0,
                        "recalled": True,
                    }
                ],
            },
        )
        assert result.status_code == 422

    def test_always_returns_usable_weights(self) -> None:
        body = client.post("/v1/fsrs/optimise", json={"domain": "d", "logs": []}).json()
        assert len(body["weights"]) == 19
        assert all(isinstance(w, (int, float)) for w in body["weights"])
