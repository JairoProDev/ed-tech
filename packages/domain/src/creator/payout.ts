/**
 * Creator payouts.
 *
 * The economic expression of the thesis. YouTube pays for attention; we pay for
 * learning. Three components, deliberately weighted so the causal term dominates:
 *
 *   BASE      per completion. Sustains new creators who have no causal estimate
 *             yet, and guarantees that publishing is never unpaid labour.
 *   BONUS     a multiple of base, driven by measured causal effect. Up to 4×.
 *             This is where a genuinely better teacher pulls away.
 *   TIPS      direct learner-to-creator payments, 85% passed through.
 *
 * Every figure is computed in integer minor units (céntimos) and never in
 * floating point. Financial arithmetic in float64 produces rounding drift that
 * is small per transaction and legally indefensible at scale.
 */

import type { UUID } from '../types.js';
import { MIN_SAMPLE_FOR_INFERENCE } from './value-added.js';

/** Payout rate per completed explanation view, in minor currency units. */
export const RATE_PER_COMPLETION_MINOR = 2n; // S/0.02

/** Share of a tip passed to the creator. The remainder covers payment fees. */
export const TIP_CREATOR_SHARE_BPS = 8500n; // 85.00%

/** Maximum causal multiplier applied to the base amount. */
export const MAX_VALUE_ADDED_MULTIPLIER = 4.0;

/** Converts a value-added effect size into multiplier headroom. */
export const VALUE_ADDED_SENSITIVITY = 12.0;

export interface ExplanationPeriodStats {
  readonly explanationId: UUID;
  readonly completions: number;
  readonly valueAdded: number | null;
  readonly valueAddedSe: number | null;
  readonly vaSampleSize: number;
  /** Tips received in the period, in minor units. */
  readonly tipsMinor: bigint;
}

export interface PayoutLine {
  readonly explanationId: UUID;
  readonly baseMinor: bigint;
  readonly valueAddedBonusMinor: bigint;
  readonly tipsMinor: bigint;
  readonly totalMinor: bigint;
  readonly multiplier: number;
  readonly valueAdded: number | null;
  readonly valueAddedSe: number | null;
  readonly sampleSize: number;
  /** Human-readable justification, stored verbatim in the payout audit record. */
  readonly explanation: string;
}

export interface PayoutStatement {
  readonly creatorId: UUID;
  readonly periodStart: Date;
  readonly periodEnd: Date;
  readonly lines: readonly PayoutLine[];
  readonly baseMinor: bigint;
  readonly valueAddedBonusMinor: bigint;
  readonly tipsMinor: bigint;
  readonly totalMinor: bigint;
  readonly currency: string;
}

/**
 * The causal multiplier.
 *
 * We subtract one standard error before paying. This is deliberate and it is the
 * ethical core of the whole scheme: we pay only for the effect we can actually
 * DISTINGUISH FROM ZERO. A creator with a large but noisy estimate is paid as if
 * their effect were at the pessimistic end of its confidence interval.
 *
 * It means we occasionally underpay genuinely excellent creators whose sample is
 * still thin. We accept that, because the alternative — paying out on noise —
 * turns the bonus into a lottery, and a lottery cannot signal quality. As sample
 * grows the standard error shrinks and the creator is paid what they earned.
 */
export function valueAddedMultiplier(
  valueAdded: number | null,
  valueAddedSe: number | null,
  sampleSize: number,
): number {
  if (valueAdded === null || sampleSize < MIN_SAMPLE_FOR_INFERENCE) return 0;

  const se = valueAddedSe ?? 0;
  if (!Number.isFinite(se)) return 0;

  const conservative = Math.max(0, valueAdded - se);
  if (conservative <= 0) return 0;

  return Math.min(MAX_VALUE_ADDED_MULTIPLIER, 1 + conservative * VALUE_ADDED_SENSITIVITY);
}

export function computePayout(params: {
  creatorId: UUID;
  periodStart: Date;
  periodEnd: Date;
  explanations: readonly ExplanationPeriodStats[];
  currency?: string;
}): PayoutStatement {
  const lines: PayoutLine[] = [];
  let totalBase = 0n;
  let totalBonus = 0n;
  let totalTips = 0n;

  for (const exp of params.explanations) {
    if (exp.completions < 0) throw new RangeError('completions must be non-negative');

    const base = BigInt(Math.trunc(exp.completions)) * RATE_PER_COMPLETION_MINOR;
    const multiplier = valueAddedMultiplier(exp.valueAdded, exp.valueAddedSe, exp.vaSampleSize);

    // Multiplier applied in basis points to stay in integer arithmetic.
    const multiplierBps = BigInt(Math.round(multiplier * 10_000));
    const bonus = (base * multiplierBps) / 10_000n;

    const tips = (exp.tipsMinor * TIP_CREATOR_SHARE_BPS) / 10_000n;
    const total = base + bonus + tips;

    totalBase += base;
    totalBonus += bonus;
    totalTips += tips;

    lines.push({
      explanationId: exp.explanationId,
      baseMinor: base,
      valueAddedBonusMinor: bonus,
      tipsMinor: tips,
      totalMinor: total,
      multiplier,
      valueAdded: exp.valueAdded,
      valueAddedSe: exp.valueAddedSe,
      sampleSize: exp.vaSampleSize,
      explanation: explainLine(exp, multiplier),
    });
  }

  return {
    creatorId: params.creatorId,
    periodStart: params.periodStart,
    periodEnd: params.periodEnd,
    lines,
    baseMinor: totalBase,
    valueAddedBonusMinor: totalBonus,
    tipsMinor: totalTips,
    totalMinor: totalBase + totalBonus + totalTips,
    currency: params.currency ?? 'PEN',
  };
}

/**
 * Every line explains itself.
 *
 * A creator must be able to read exactly why they were paid what they were paid,
 * without contacting support and without trusting us. Opaque creator payouts are
 * the single most reliable way to lose the creators you most want to keep.
 */
function explainLine(exp: ExplanationPeriodStats, multiplier: number): string {
  if (exp.vaSampleSize < MIN_SAMPLE_FOR_INFERENCE) {
    return (
      `${exp.completions} completions at base rate. Causal bonus not yet available: ` +
      `${exp.vaSampleSize} of ${MIN_SAMPLE_FOR_INFERENCE} randomised assignments collected. ` +
      'Once the threshold is reached this explanation becomes eligible for up to 4× base.'
    );
  }
  if (multiplier === 0) {
    return (
      `${exp.completions} completions at base rate. Measured effect ` +
      `${fmt(exp.valueAdded)} ± ${fmt(exp.valueAddedSe)} over ${exp.vaSampleSize} randomised ` +
      'assignments is not distinguishable from zero, so no causal bonus applies. ' +
      'The estimate is re-computed every period as more data arrives.'
    );
  }
  return (
    `${exp.completions} completions at base rate, multiplied by ${multiplier.toFixed(2)}×. ` +
    `Learners randomly assigned to this explanation gained ${fmt(exp.valueAdded)} ` +
    `± ${fmt(exp.valueAddedSe)} more mastery than those assigned to alternatives ` +
    `(n=${exp.vaSampleSize}). The bonus is computed on the conservative bound ` +
    `(effect minus one standard error).`
  );
}

function fmt(n: number | null): string {
  return n === null || !Number.isFinite(n) ? '—' : n.toFixed(4);
}

/** Present minor units for display. */
export function formatMinor(minor: bigint, currency = 'PEN', locale = 'es-PE'): string {
  const asNumber = Number(minor) / 100;
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(asNumber);
}

/**
 * Split a revenue pool across creators in proportion to earned payouts.
 *
 * Applied when total earned exceeds the pool available in a period, which is the
 * normal state of a growing platform. Scaling proportionally preserves the
 * relative signal — a creator who earned twice as much still receives twice as
 * much — while keeping payouts within revenue. Remainder minor units go to the
 * largest line so the pool balances to the last céntimo.
 */
export function distributePool(
  statements: readonly PayoutStatement[],
  poolMinor: bigint,
): ReadonlyMap<UUID, bigint> {
  const result = new Map<UUID, bigint>();

  let totalEarned = 0n;
  for (const s of statements) totalEarned += s.totalMinor;

  if (totalEarned === 0n) return result;

  // Pool covers everything: pay in full.
  if (poolMinor >= totalEarned) {
    for (const s of statements) result.set(s.creatorId, s.totalMinor);
    return result;
  }

  let distributed = 0n;
  let largestId: UUID | null = null;
  let largestAmount = -1n;

  for (const s of statements) {
    const share = (s.totalMinor * poolMinor) / totalEarned;
    result.set(s.creatorId, share);
    distributed += share;
    if (s.totalMinor > largestAmount) {
      largestAmount = s.totalMinor;
      largestId = s.creatorId;
    }
  }

  const remainder = poolMinor - distributed;
  if (remainder > 0n && largestId !== null) {
    result.set(largestId, (result.get(largestId) ?? 0n) + remainder);
  }

  return result;
}
