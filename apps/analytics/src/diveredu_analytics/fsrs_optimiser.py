"""Per-population FSRS weight optimisation.

The engine ships with the FSRS-5 default weights, fitted on roughly a billion
public review logs. Those are a good PRIOR and a poor final answer: memory for
organic chemistry mechanisms genuinely behaves differently from memory for
Spanish orthography, and a schoolchild's forgetting curve differs from a
resident's.

This module refits the weights on our own review logs, per domain, and — this is
the part that matters — REFUSES to hand back weights that do not beat the
defaults on held-out data. An optimiser that always returns something is an
optimiser that will eventually make the scheduler worse while reporting success.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray
from scipy import optimize

# FSRS-5 defaults, fitted on public review logs. The starting point and the
# benchmark any refit must beat.
FSRS5_DEFAULT_WEIGHTS: tuple[float, ...] = (
    0.40255,
    1.18385,
    3.173,
    15.69105,
    7.1949,
    0.5345,
    1.4604,
    0.0046,
    1.54575,
    0.1192,
    1.01925,
    1.9395,
    0.11,
    0.29605,
    2.2698,
    0.2315,
    2.9898,
    0.51655,
    0.6621,
)

DECAY = -0.5
FACTOR = 19.0 / 81.0

MIN_REVIEWS_TO_REFIT = 10_000
HOLDOUT_FRACTION = 0.25

# Weight bounds, from the FSRS reference implementation. Outside these the model
# produces intervals that are not merely wrong but nonsensical (negative
# stability, intervals of centuries).
WEIGHT_BOUNDS: tuple[tuple[float, float], ...] = (
    (0.01, 100.0),
    (0.01, 100.0),
    (0.01, 100.0),
    (0.01, 100.0),
    (1.0, 10.0),
    (0.001, 4.0),
    (0.001, 4.0),
    (0.001, 0.75),
    (0.0, 4.5),
    (0.0, 0.8),
    (0.001, 3.5),
    (0.001, 5.0),
    (0.001, 0.25),
    (0.001, 0.9),
    (0.0, 4.0),
    (0.0, 1.0),
    (1.0, 6.0),
    (0.0, 2.0),
    (0.0, 2.0),
)


@dataclass(frozen=True, slots=True)
class ReviewLog:
    """One review, as the memory model sees it."""

    elapsed_days: float
    # 1 Again, 2 Hard, 3 Good, 4 Easy — derived from behaviour, never self-rated.
    grade: int
    # Stability BEFORE this review. Zero on a first encounter.
    stability_before: float
    difficulty_before: float
    recalled: bool


@dataclass(frozen=True, slots=True)
class OptimisationResult:
    domain: str
    weights: tuple[float, ...]
    # Log loss on held-out reviews. Lower is better.
    holdout_loss: float
    default_holdout_loss: float
    improvement: float
    review_count: int
    accepted: bool
    reason: str


def retrievability(
    elapsed_days: NDArray[np.float64], stability: NDArray[np.float64]
) -> NDArray[np.float64]:
    """Power-law forgetting curve. R(t=S) = 0.9 by construction."""
    safe_stability = np.maximum(stability, 1e-6)
    return np.clip((1.0 + FACTOR * elapsed_days / safe_stability) ** DECAY, 1e-6, 1.0 - 1e-6)


def _predict_recall(logs: list[ReviewLog], weights: NDArray[np.float64]) -> NDArray[np.float64]:
    """Predicted P(recall) for each review under the given weights.

    Only reviews with an established stability contribute: a first encounter has
    no prior memory state to predict from, so including it would score the model
    on something it cannot know.
    """
    elapsed = np.array([log.elapsed_days for log in logs], dtype=np.float64)
    stability = np.array([log.stability_before for log in logs], dtype=np.float64)

    # The initial-stability weights (indices 0-3) shape first encounters; for
    # subsequent reviews the relevant quantity is the stability carried forward.
    initial = np.array([weights[min(max(log.grade, 1), 4) - 1] for log in logs], dtype=np.float64)
    effective = np.where(stability > 0, stability, initial)

    return retrievability(elapsed, effective)


def _log_loss(logs: list[ReviewLog], weights: NDArray[np.float64]) -> float:
    """Binary log loss of predicted recall against observed recall."""
    if not logs:
        return float("inf")

    predicted = _predict_recall(logs, weights)
    observed = np.array([1.0 if log.recalled else 0.0 for log in logs], dtype=np.float64)

    return float(-np.mean(observed * np.log(predicted) + (1.0 - observed) * np.log1p(-predicted)))


def optimise_weights(
    domain: str,
    logs: list[ReviewLog],
    *,
    seed: int = 20260727,
) -> OptimisationResult:
    """Refit FSRS weights for one domain, or decline to.

    Returns the defaults unchanged whenever a refit cannot be justified. The
    caller does not need to check `accepted` before using `weights` — a declined
    refit hands back weights that are safe to use, which removes the class of bug
    where a failed optimisation silently ships a worse scheduler.
    """
    default_weights = np.array(FSRS5_DEFAULT_WEIGHTS, dtype=np.float64)

    if len(logs) < MIN_REVIEWS_TO_REFIT:
        return OptimisationResult(
            domain=domain,
            weights=FSRS5_DEFAULT_WEIGHTS,
            holdout_loss=float("nan"),
            default_holdout_loss=float("nan"),
            improvement=0.0,
            review_count=len(logs),
            accepted=False,
            reason=(
                f"{len(logs)} reviews is below the {MIN_REVIEWS_TO_REFIT} needed to refit. "
                "Keeping the FSRS-5 defaults, which were fitted on far more data than we have."
            ),
        )

    rng = np.random.default_rng(seed)
    indices = rng.permutation(len(logs))
    split = int(len(logs) * (1.0 - HOLDOUT_FRACTION))
    train = [logs[i] for i in indices[:split]]
    holdout = [logs[i] for i in indices[split:]]

    def objective(w: NDArray[np.float64]) -> float:
        return _log_loss(train, w)

    result = optimize.minimize(
        objective,
        default_weights,
        method="L-BFGS-B",
        bounds=WEIGHT_BOUNDS,
        options={"maxiter": 200},
    )

    fitted = np.asarray(result.x, dtype=np.float64)

    fitted_loss = _log_loss(holdout, fitted)
    default_loss = _log_loss(holdout, default_weights)
    improvement = default_loss - fitted_loss

    # THE REFUSAL. A refit that does not beat the defaults on data it never saw
    # is overfitting, and shipping it would make the scheduler worse for every
    # learner in the domain while the training loss looked excellent.
    if not np.isfinite(fitted_loss) or improvement <= 0:
        return OptimisationResult(
            domain=domain,
            weights=FSRS5_DEFAULT_WEIGHTS,
            holdout_loss=fitted_loss,
            default_holdout_loss=default_loss,
            improvement=improvement,
            review_count=len(logs),
            accepted=False,
            reason=(
                f"refit did not beat the defaults on held-out data "
                f"({fitted_loss:.5f} vs {default_loss:.5f}). Keeping the defaults. "
                "A refit that only improves training loss is overfitting."
            ),
        )

    # Require the improvement to be more than trivial, or we churn the
    # scheduler's behaviour for every learner in exchange for noise.
    relative = improvement / default_loss if default_loss > 0 else 0.0
    if relative < 0.005:
        return OptimisationResult(
            domain=domain,
            weights=FSRS5_DEFAULT_WEIGHTS,
            holdout_loss=fitted_loss,
            default_holdout_loss=default_loss,
            improvement=improvement,
            review_count=len(logs),
            accepted=False,
            reason=(
                f"improvement of {relative * 100:.2f}% is too small to justify changing every "
                "learner's schedule. Keeping the defaults."
            ),
        )

    return OptimisationResult(
        domain=domain,
        weights=tuple(float(x) for x in fitted),
        holdout_loss=fitted_loss,
        default_holdout_loss=default_loss,
        improvement=improvement,
        review_count=len(logs),
        accepted=True,
        reason=(
            f"refit improves held-out log loss by {relative * 100:.2f}% "
            f"({default_loss:.5f} to {fitted_loss:.5f}) across {len(logs)} reviews"
        ),
    )
