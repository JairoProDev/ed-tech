"""FastAPI service exposing the batch psychometrics jobs.

Deliberately a SERVICE rather than a library imported by the Node process:
these jobs are CPU-bound, run for minutes, and hold large matrices in memory.
Running them inside the request path of the web app would block the event loop
and couple the API's memory ceiling to the size of the item bank.

Every endpoint is idempotent and safe to re-run. Calibration jobs get killed by
deploys, and a job that cannot simply be run again is a job that produces
half-calibrated banks nobody notices.
"""

from __future__ import annotations

import logging
import os
from typing import Literal

import numpy as np
from fastapi import FastAPI, HTTPException
from numpy.typing import NDArray
from pydantic import BaseModel, Field

from .causal import (
    ALL_STRATA,
    Assignment,
    BalanceCheck,
    Stratum,
    check_balance,
    estimate_value_added,
)
from .fsrs_optimiser import ReviewLog, optimise_weights
from .irt import calibrate, flag_quality_issues

logger = logging.getLogger("diveredu.analytics")

app = FastAPI(
    title="Diveredu Analytics",
    version="1.0.0",
    description="Batch psychometrics: IRT calibration, causal value-added, FSRS optimisation.",
)


# ─────────────────────────────────────────────────────────────────────────────
# Health
# ─────────────────────────────────────────────────────────────────────────────


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "diveredu-analytics"}


# ─────────────────────────────────────────────────────────────────────────────
# IRT calibration
# ─────────────────────────────────────────────────────────────────────────────


class CalibrationRequest(BaseModel):
    item_ids: list[str] = Field(min_length=1)
    # Flat row-major response matrix, with -1 marking "not seen". A flat array
    # rather than nested lists because a 10k x 5k matrix as nested JSON arrays
    # costs an enormous amount of parse time and memory.
    responses_flat: list[int]
    n_examinees: int = Field(gt=0)
    options_per_item: int = Field(default=5, ge=2, le=10)
    p_values: dict[str, float] = Field(default_factory=dict)
    point_biserials: dict[str, float] = Field(default_factory=dict)


class CalibratedItem(BaseModel):
    item_id: str
    a: float
    b: float
    c: float
    calibrated_n: int
    se_a: float | None
    se_b: float | None
    converged: bool


class QualityFlagOut(BaseModel):
    item_id: str
    reason: str
    severity: str


class CalibrationResponse(BaseModel):
    items: list[CalibratedItem]
    flags: list[QualityFlagOut]
    iterations: int
    converged: bool


@app.post("/v1/calibrate", response_model=CalibrationResponse)
def run_calibration(request: CalibrationRequest) -> CalibrationResponse:
    n_items = len(request.item_ids)
    expected = request.n_examinees * n_items

    if len(request.responses_flat) != expected:
        raise HTTPException(
            status_code=422,
            detail=(
                f"responses_flat has {len(request.responses_flat)} entries, expected "
                f"{expected} for {request.n_examinees} examinees x {n_items} items"
            ),
        )

    flat = np.asarray(request.responses_flat, dtype=np.int8)
    matrix = flat.reshape(request.n_examinees, n_items)

    # -1 means the examinee never saw the item. This mask is essential: the
    # response matrix is sparse by construction because adaptive selection means
    # each learner sees a small subset, and treating unseen as incorrect would
    # bias every item toward "impossibly hard".
    observed = matrix >= 0
    responses = np.where(observed, matrix, 0).astype(np.int8)

    result = calibrate(
        responses,
        observed,
        request.item_ids,
        options_per_item=request.options_per_item,
    )

    flags = flag_quality_issues(result, request.p_values, request.point_biserials)

    logger.info(
        "calibrated %d items over %d examinees in %d iterations (converged=%s), %d flags",
        n_items,
        request.n_examinees,
        result.iterations,
        result.converged,
        len(flags),
    )

    return CalibrationResponse(
        items=[
            CalibratedItem(
                item_id=item.item_id,
                a=item.a,
                b=item.b,
                c=item.c,
                calibrated_n=item.calibrated_n,
                se_a=None if not np.isfinite(item.se_a) else item.se_a,
                se_b=None if not np.isfinite(item.se_b) else item.se_b,
                converged=item.converged,
            )
            for item in result.items
        ],
        flags=[
            QualityFlagOut(item_id=f.item_id, reason=f.reason, severity=f.severity) for f in flags
        ],
        iterations=result.iterations,
        converged=result.converged,
    )


# ─────────────────────────────────────────────────────────────────────────────
# Causal value-added
# ─────────────────────────────────────────────────────────────────────────────


class AssignmentIn(BaseModel):
    user_id: str
    explanation_id: str
    stratum: Literal["low", "mid", "high"]
    arm: Literal["random", "chosen", "none"]
    outcome_delta: float | None = None
    prior_mastery: float | None = None


class ValueAddedRequest(BaseModel):
    explanation_id: str
    assignments: list[AssignmentIn]
    # OUTCOME DELTAS for learners randomly assigned to a DIFFERENT explanation
    # of the same concept, keyed by stratum. The counterfactual.
    baseline_by_stratum: dict[str, list[float]]
    # PRIOR MASTERY for those same control learners.
    #
    # A separate field, and the distinction is load-bearing: the balance check
    # compares prior mastery across arms, while the effect estimate compares
    # outcome deltas. Feeding deltas into the balance check compares two
    # different quantities and produces a standardised difference that means
    # nothing — which would then randomly block or permit payouts.
    #
    # Optional, because callers with a legacy pipeline may not have it. When it
    # is absent we do NOT silently assume balance: `balance_checked` is false
    # and the reason says so, because "we did not look" and "we looked and it
    # was fine" must never be reported identically.
    baseline_prior_by_stratum: dict[str, list[float]] | None = None


class StratumEffectOut(BaseModel):
    stratum: str
    effect: float
    standard_error: float
    n_treated: int
    n_control: int


class BalanceCheckOut(BaseModel):
    stratum: str
    standardised_difference: float
    balanced: bool
    n_treated: int
    n_control: int


class ValueAddedResponse(BaseModel):
    explanation_id: str
    value_added: float | None
    standard_error: float | None
    sample_size: int
    conservative_bound: float
    per_stratum: list[StratumEffectOut]
    balance: list[BalanceCheckOut]
    # False when the balance check could not be run at all. Distinct from
    # `balance` being empty-but-fine: "we did not look" and "we looked and it
    # was fine" must never be reported identically.
    balance_checked: bool
    # False when randomisation looks broken OR could not be verified. The payout
    # job MUST NOT run on a result with this false.
    usable_for_payout: bool
    reason: str


@app.post("/v1/value-added", response_model=ValueAddedResponse)
def run_value_added(request: ValueAddedRequest) -> ValueAddedResponse:
    assignments = [
        Assignment(
            user_id=a.user_id,
            explanation_id=a.explanation_id,
            stratum=a.stratum,
            arm=a.arm,
            outcome_delta=a.outcome_delta,
        )
        for a in request.assignments
    ]

    baseline = {
        stratum: np.asarray(values, dtype=np.float64)
        for stratum, values in request.baseline_by_stratum.items()
    }

    estimate = estimate_value_added(request.explanation_id, assignments, baseline)  # type: ignore[arg-type]

    # Randomisation balance. If PRIOR MASTERY is imbalanced across arms within a
    # stratum, the randomisation is broken and every causal number here is
    # meaningless — a seeding bug, a caching bug, a filter applied before
    # assignment. Better to block the payout than to pay on it.
    treated_prior: dict[Stratum, list[float]] = {"low": [], "mid": [], "high": []}
    for a in request.assignments:
        if a.arm == "random" and a.prior_mastery is not None:
            treated_prior[a.stratum].append(a.prior_mastery)

    balance: list[BalanceCheck] = []
    balance_checked = False

    if request.baseline_prior_by_stratum is not None:
        balance = check_balance(
            {k: np.asarray(v, dtype=np.float64) for k, v in treated_prior.items()},
            _narrow_strata(request.baseline_prior_by_stratum),
        )
        balance_checked = len(balance) > 0

    balanced = all(check.balanced for check in balance) if balance else False

    return ValueAddedResponse(
        explanation_id=estimate.explanation_id,
        value_added=estimate.value_added,
        standard_error=estimate.standard_error,
        sample_size=estimate.sample_size,
        conservative_bound=estimate.conservative_bound,
        per_stratum=[
            StratumEffectOut(
                stratum=e.stratum,
                effect=e.effect,
                standard_error=e.standard_error if np.isfinite(e.standard_error) else 0.0,
                n_treated=e.n_treated,
                n_control=e.n_control,
            )
            for e in estimate.per_stratum
        ],
        balance=[
            BalanceCheckOut(
                stratum=b.stratum,
                standardised_difference=b.standardised_difference,
                balanced=b.balanced,
                n_treated=b.n_treated,
                n_control=b.n_control,
            )
            for b in balance
        ],
        balance_checked=balance_checked,
        usable_for_payout=balanced and estimate.value_added is not None,
        reason=_payout_reason(estimate.reason, balance_checked, balanced),
    )


def _narrow_strata(raw: dict[str, list[float]]) -> dict[Stratum, NDArray[np.float64]]:
    """Narrow JSON-supplied stratum keys to the three we actually have.

    Rejects an unknown key rather than dropping it. A typo like "medium" would
    otherwise leave that stratum's control data missing, the balance check would
    silently skip the stratum, and the caller would get a payout blocked for a
    reason that has nothing to do with the real problem.
    """
    unknown = sorted(set(raw) - set(ALL_STRATA))
    if unknown:
        raise HTTPException(
            status_code=422,
            detail=f"unknown strata {unknown}; expected some subset of {list(ALL_STRATA)}",
        )

    return {
        stratum: np.asarray(raw[stratum], dtype=np.float64)
        for stratum in ALL_STRATA
        if stratum in raw
    }


def _payout_reason(estimate_reason: str, balance_checked: bool, balanced: bool) -> str:
    if not balance_checked:
        return (
            "randomisation balance could NOT be verified: baseline_prior_by_stratum was not "
            "supplied, so we cannot confirm the arms are comparable. Payout is blocked. "
            "Not looking is not the same as looking and finding nothing wrong. "
            f"(Effect estimate, unusable for payout: {estimate_reason})"
        )
    if not balanced:
        return (
            "randomisation balance check FAILED: prior mastery differs across arms beyond the "
            "acceptable threshold. The assignment mechanism is broken and no causal estimate "
            "from it should be paid on."
        )
    return estimate_reason


# ─────────────────────────────────────────────────────────────────────────────
# FSRS optimisation
# ─────────────────────────────────────────────────────────────────────────────


class ReviewLogIn(BaseModel):
    elapsed_days: float = Field(ge=0)
    grade: int = Field(ge=1, le=4)
    stability_before: float = Field(ge=0)
    difficulty_before: float = Field(ge=1, le=10)
    recalled: bool


class FsrsRequest(BaseModel):
    domain: str
    logs: list[ReviewLogIn]


class FsrsResponse(BaseModel):
    domain: str
    weights: list[float]
    accepted: bool
    holdout_loss: float | None
    default_holdout_loss: float | None
    improvement: float
    review_count: int
    reason: str


@app.post("/v1/fsrs/optimise", response_model=FsrsResponse)
def run_fsrs_optimisation(request: FsrsRequest) -> FsrsResponse:
    logs = [
        ReviewLog(
            elapsed_days=log.elapsed_days,
            grade=log.grade,
            stability_before=log.stability_before,
            difficulty_before=log.difficulty_before,
            recalled=log.recalled,
        )
        for log in request.logs
    ]

    result = optimise_weights(request.domain, logs)

    logger.info(
        "fsrs optimisation for %s: accepted=%s, %d reviews, improvement=%.5f",
        result.domain,
        result.accepted,
        result.review_count,
        result.improvement,
    )

    return FsrsResponse(
        domain=result.domain,
        weights=list(result.weights),
        accepted=result.accepted,
        holdout_loss=None if not np.isfinite(result.holdout_loss) else result.holdout_loss,
        default_holdout_loss=(
            None if not np.isfinite(result.default_holdout_loss) else result.default_holdout_loss
        ),
        improvement=result.improvement if np.isfinite(result.improvement) else 0.0,
        review_count=result.review_count,
        reason=result.reason,
    )


def main() -> None:
    import uvicorn

    uvicorn.run(
        "diveredu_analytics.app:app",
        host=os.environ.get("ANALYTICS_HOST", "0.0.0.0"),
        port=int(os.environ.get("ANALYTICS_PORT", "8000")),
        log_level="info",
    )


if __name__ == "__main__":
    main()
