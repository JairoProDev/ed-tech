"""Batch IRT calibration by marginal maximum likelihood.

THE SECOND SPEED
The TypeScript engine runs online Elo on every response, which moves item
difficulty from response one. That is fast and rough. This module is the slow,
precise half: it jointly estimates discrimination, difficulty and guessing from
the full response matrix using marginal maximum likelihood with an EM algorithm.

Elo seeds this; this overwrites Elo. Neither is ever hand-authored — that is
architectural rule #5.

WHY MMLE RATHER THAN JOINT ML
Joint maximum likelihood estimates item and person parameters simultaneously and
is inconsistent: as the number of examinees grows, the item parameter estimates
do NOT converge to the truth, because each new examinee adds a new nuisance
parameter. MMLE integrates ability out against a population prior, which
restores consistency. With millions of responses that distinction stops being
academic and starts being the difference between a calibrated bank and a
confidently wrong one.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray
from scipy import optimize

# Below this many responses, `a` and `c` are not identifiable and we hold them
# at the prior, letting only `b` move. Mirrors MIN_RESPONSES_FOR_FULL_CALIBRATION
# in the TypeScript engine — the two must agree or the scale drifts.
MIN_RESPONSES_FOR_FULL_CALIBRATION = 200

# Quadrature grid for integrating over the ability distribution.
QUADRATURE_POINTS = 41
THETA_MIN = -4.0
THETA_MAX = 4.0

# Parameter bounds. Values outside these are not psychometrically meaningful and
# usually indicate a degenerate item rather than a real estimate.
A_BOUNDS = (0.2, 3.0)
B_BOUNDS = (-4.0, 4.0)
C_BOUNDS = (0.0, 0.45)


@dataclass(frozen=True, slots=True)
class ItemParameters:
    """Estimated 3PL parameters for one item."""

    item_id: str
    a: float
    b: float
    c: float
    calibrated_n: int
    # Standard errors from the observed information matrix. Reported so the
    # engine can decline to trust a parameter it has barely measured.
    se_a: float
    se_b: float
    converged: bool


@dataclass(frozen=True, slots=True)
class CalibrationResult:
    items: list[ItemParameters]
    iterations: int
    converged: bool
    log_likelihood: float


def three_pl(theta: NDArray[np.float64], a: float, b: float, c: float) -> NDArray[np.float64]:
    """P(correct | theta) under the 3-parameter logistic model."""
    z = np.clip(a * (theta - b), -35.0, 35.0)
    return c + (1.0 - c) / (1.0 + np.exp(-z))


def _quadrature() -> tuple[NDArray[np.float64], NDArray[np.float64]]:
    """Gauss-Hermite-like grid with a standard normal prior.

    A fixed grid rather than adaptive quadrature: the ability distribution is
    assumed N(0,1) by construction (that is what defines the scale), so the
    integration region never moves and adaptivity buys nothing.
    """
    nodes = np.linspace(THETA_MIN, THETA_MAX, QUADRATURE_POINTS)
    weights = np.exp(-0.5 * nodes**2)
    weights /= weights.sum()
    return nodes, weights


def _posterior_by_examinee(
    responses: NDArray[np.int8],
    observed: NDArray[np.bool_],
    params: NDArray[np.float64],
    nodes: NDArray[np.float64],
    weights: NDArray[np.float64],
) -> NDArray[np.float64]:
    """E-step: posterior distribution over ability for each examinee.

    Works in log space. A 200-item response vector underflows float64 in the
    product form, which produces silent zeros and a posterior of NaN.
    """
    n_examinees = responses.shape[0]
    n_nodes = nodes.shape[0]

    log_posterior = np.zeros((n_examinees, n_nodes), dtype=np.float64)

    for j in range(params.shape[0]):
        a, b, c = params[j]
        p = three_pl(nodes, a, b, c)
        p = np.clip(p, 1e-9, 1.0 - 1e-9)
        log_p = np.log(p)
        log_q = np.log1p(-p)

        mask = observed[:, j]
        if not mask.any():
            continue
        correct = responses[mask, j].astype(bool)

        contribution = np.where(correct[:, None], log_p[None, :], log_q[None, :])
        log_posterior[mask] += contribution

    log_posterior += np.log(weights)[None, :]
    log_posterior -= log_posterior.max(axis=1, keepdims=True)

    posterior = np.exp(log_posterior)
    total = posterior.sum(axis=1, keepdims=True)
    total[total == 0] = 1.0
    return np.asarray(posterior / total, dtype=np.float64)


def _expected_counts(
    responses: NDArray[np.int8],
    observed: NDArray[np.bool_],
    posterior: NDArray[np.float64],
) -> tuple[NDArray[np.float64], NDArray[np.float64]]:
    """Expected number attempting and succeeding at each ability node."""
    n_items = responses.shape[1]
    n_nodes = posterior.shape[1]

    n_at_node = np.zeros((n_items, n_nodes), dtype=np.float64)
    r_at_node = np.zeros((n_items, n_nodes), dtype=np.float64)

    for j in range(n_items):
        mask = observed[:, j]
        if not mask.any():
            continue
        post = posterior[mask]
        n_at_node[j] = post.sum(axis=0)
        correct = responses[mask, j].astype(bool)
        r_at_node[j] = post[correct].sum(axis=0)

    return n_at_node, r_at_node


def _fit_item(
    n_at_node: NDArray[np.float64],
    r_at_node: NDArray[np.float64],
    nodes: NDArray[np.float64],
    start: NDArray[np.float64],
    estimate_a_and_c: bool,
    default_c: float,
) -> tuple[NDArray[np.float64], bool]:
    """M-step for a single item: maximise the expected complete-data likelihood."""

    def negative_log_likelihood(x: NDArray[np.float64]) -> float:
        if estimate_a_and_c:
            a, b, c = x[0], x[1], x[2]
        else:
            a, b, c = 1.0, x[0], default_c

        p = np.clip(three_pl(nodes, a, b, c), 1e-9, 1.0 - 1e-9)
        wrong = n_at_node - r_at_node
        ll = float(np.sum(r_at_node * np.log(p) + wrong * np.log1p(-p)))
        return -ll

    if estimate_a_and_c:
        x0 = start
        bounds = [A_BOUNDS, B_BOUNDS, C_BOUNDS]
    else:
        x0 = np.array([start[1]])
        bounds = [B_BOUNDS]

    result = optimize.minimize(
        negative_log_likelihood,
        x0,
        method="L-BFGS-B",
        bounds=bounds,
    )

    if estimate_a_and_c:
        fitted = np.asarray(result.x, dtype=np.float64)
    else:
        fitted = np.array([1.0, float(result.x[0]), default_c])

    return fitted, bool(result.success)


def _standard_errors(
    params: NDArray[np.float64],
    n_at_node: NDArray[np.float64],
    nodes: NDArray[np.float64],
) -> tuple[float, float]:
    """Standard errors from the observed Fisher information.

    Returns infinities rather than a fabricated small number when the
    information matrix is singular — which happens for an item everyone got
    right, and where a confident-looking SE would be a lie.
    """
    a, b, c = params
    p = np.clip(three_pl(nodes, a, b, c), 1e-9, 1.0 - 1e-9)
    q = 1.0 - p

    # d(logit)/da and /db for the 3PL.
    dp_da = (1.0 - c) * (nodes - b) * (p - c) * q / ((1.0 - c) * p) if a > 0 else np.zeros_like(p)
    dp_db = -a * (p - c) * q / ((1.0 - c) * p) * (1.0 - c)

    w = n_at_node / np.maximum(p * q, 1e-12)

    i_aa = float(np.sum(w * dp_da**2))
    i_bb = float(np.sum(w * dp_db**2))
    i_ab = float(np.sum(w * dp_da * dp_db))

    det = i_aa * i_bb - i_ab**2
    if det <= 0 or not np.isfinite(det):
        return float("inf"), float("inf")

    return float(np.sqrt(i_bb / det)), float(np.sqrt(i_aa / det))


def calibrate(
    responses: NDArray[np.int8],
    observed: NDArray[np.bool_],
    item_ids: list[str],
    *,
    options_per_item: int = 5,
    max_iterations: int = 60,
    tolerance: float = 1e-4,
) -> CalibrationResult:
    """Estimate 3PL parameters for a response matrix.

    Args:
        responses: (examinees x items), 1 correct / 0 incorrect.
        observed:  (examinees x items), True where the examinee saw the item.
                   The matrix is sparse by construction — adaptive selection
                   means most learners see a small subset — so an explicit
                   observation mask is required rather than treating unseen as
                   incorrect, which would bias every item toward "hard".
    """
    if responses.shape != observed.shape:
        raise ValueError("responses and observed must have the same shape")
    if responses.shape[1] != len(item_ids):
        raise ValueError("item_ids length must match the number of item columns")

    n_items = responses.shape[1]
    nodes, weights = _quadrature()

    response_counts = observed.sum(axis=0).astype(int)
    default_c = 1.0 / options_per_item

    # Start from the prior. Deliberately not from a heuristic based on observed
    # proportion correct: that couples the starting point to the data in a way
    # that makes convergence failures hard to distinguish from bad data.
    params = np.tile(np.array([1.0, 0.0, default_c]), (n_items, 1))

    previous_ll = -np.inf
    converged = False
    iteration = 0

    iteration = 0
    for iteration in range(1, max_iterations + 1):  # noqa: B007
        posterior = _posterior_by_examinee(responses, observed, params, nodes, weights)
        n_at_node, r_at_node = _expected_counts(responses, observed, posterior)

        log_likelihood = 0.0
        for j in range(n_items):
            if response_counts[j] == 0:
                continue

            estimate_full = response_counts[j] >= MIN_RESPONSES_FOR_FULL_CALIBRATION
            fitted, _ok = _fit_item(
                n_at_node[j],
                r_at_node[j],
                nodes,
                params[j],
                estimate_full,
                default_c,
            )
            params[j] = fitted

            p = np.clip(three_pl(nodes, *fitted), 1e-9, 1.0 - 1e-9)
            wrong = n_at_node[j] - r_at_node[j]
            log_likelihood += float(np.sum(r_at_node[j] * np.log(p) + wrong * np.log1p(-p)))

        if abs(log_likelihood - previous_ll) < tolerance:
            converged = True
            break
        previous_ll = log_likelihood

    # Final E-step so the standard errors reflect the fitted parameters.
    posterior = _posterior_by_examinee(responses, observed, params, nodes, weights)
    n_at_node, _ = _expected_counts(responses, observed, posterior)

    items: list[ItemParameters] = []
    for j, item_id in enumerate(item_ids):
        se_b, se_a = _standard_errors(params[j], n_at_node[j], nodes)
        items.append(
            ItemParameters(
                item_id=item_id,
                a=float(params[j][0]),
                b=float(params[j][1]),
                c=float(params[j][2]),
                calibrated_n=int(response_counts[j]),
                se_a=se_a,
                se_b=se_b,
                converged=converged,
            )
        )

    return CalibrationResult(
        items=items,
        iterations=iteration,
        converged=converged,
        log_likelihood=previous_ll,
    )


@dataclass(frozen=True, slots=True)
class QualityFlag:
    item_id: str
    reason: str
    severity: str


def flag_quality_issues(
    result: CalibrationResult,
    p_values: dict[str, float],
    point_biserials: dict[str, float],
) -> list[QualityFlag]:
    """Automated quality control on the calibrated bank.

    Mirrors the thresholds in the TypeScript `assessItemQuality`. Duplicated
    deliberately: this job can retire an item without the application being
    involved, so it must be able to make the judgement independently rather than
    calling back into a service that might be down or a version behind.
    """
    flags: list[QualityFlag] = []

    for item in result.items:
        if item.calibrated_n < 60:
            continue

        pb = point_biserials.get(item.item_id)
        if pb is not None and pb < 0:
            flags.append(
                QualityFlag(
                    item.item_id,
                    f"negative point-biserial ({pb:.3f}): stronger examinees are answering "
                    "this incorrectly, which usually means the key is wrong",
                    "retire",
                )
            )
            continue

        if item.calibrated_n >= MIN_RESPONSES_FOR_FULL_CALIBRATION and item.a < 0.4:
            flags.append(
                QualityFlag(
                    item.item_id,
                    f"discrimination a={item.a:.3f} below 0.4: the item does not separate "
                    "examinees who know from those who do not",
                    "retire",
                )
            )
            continue

        p = p_values.get(item.item_id)
        if p is not None:
            if p > 0.95:
                flags.append(
                    QualityFlag(
                        item.item_id,
                        f"p-value {p:.3f}: trivial, carries no information",
                        "retire",
                    )
                )
                continue
            if p < 0.15:
                flags.append(
                    QualityFlag(
                        item.item_id,
                        f"p-value {p:.3f}: near-universal failure, usually an ambiguous stem",
                        "retire",
                    )
                )
                continue

        if not np.isfinite(item.se_b) or item.se_b > 0.5:
            flags.append(
                QualityFlag(
                    item.item_id,
                    f"difficulty standard error {item.se_b:.3f} is too wide to trust",
                    "monitor",
                )
            )

    return flags
