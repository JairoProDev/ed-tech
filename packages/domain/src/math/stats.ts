/**
 * Numerical primitives. Deliberately dependency-free: this module is shipped to
 * the browser for offline scoring, so every byte and every behaviour is ours.
 */

export function clamp(value: number, min: number, max: number): number {
  if (min > max) throw new RangeError(`clamp: min ${min} exceeds max ${max}`);
  return Math.min(max, Math.max(min, value));
}

/** Numerically stable logistic. Avoids overflow for |x| large. */
export function logistic(x: number): number {
  if (x >= 0) {
    const z = Math.exp(-x);
    return 1 / (1 + z);
  }
  const z = Math.exp(x);
  return z / (1 + z);
}

export function logit(p: number): number {
  if (p <= 0 || p >= 1) throw new RangeError(`logit undefined at p=${p}`);
  return Math.log(p / (1 - p));
}

export function mean(xs: readonly number[]): number {
  if (xs.length === 0) throw new RangeError('mean of empty array');
  let sum = 0;
  for (const x of xs) sum += x;
  return sum / xs.length;
}

/** Sample variance (Bessel-corrected). Returns 0 for a single observation. */
export function variance(xs: readonly number[]): number {
  if (xs.length === 0) throw new RangeError('variance of empty array');
  if (xs.length === 1) return 0;
  const m = mean(xs);
  let acc = 0;
  for (const x of xs) acc += (x - m) ** 2;
  return acc / (xs.length - 1);
}

export function standardDeviation(xs: readonly number[]): number {
  return Math.sqrt(variance(xs));
}

/** Standard error of the mean. */
export function standardError(xs: readonly number[]): number {
  if (xs.length === 0) throw new RangeError('standardError of empty array');
  return Math.sqrt(variance(xs) / xs.length);
}

export function weightedMean(values: readonly number[], weights: readonly number[]): number {
  if (values.length !== weights.length) {
    throw new RangeError(`weightedMean: length mismatch ${values.length} vs ${weights.length}`);
  }
  if (values.length === 0) throw new RangeError('weightedMean of empty array');
  let num = 0;
  let den = 0;
  for (let i = 0; i < values.length; i++) {
    const w = weights[i]!;
    if (w < 0) throw new RangeError('weightedMean: negative weight');
    num += values[i]! * w;
    den += w;
  }
  if (den === 0) throw new RangeError('weightedMean: weights sum to zero');
  return num / den;
}

/**
 * Standard error of a weighted mean of independent stratum estimates.
 *
 * We treat each stratum effect as an independent estimate with variance
 * proportional to 1/n. This is the estimator behind every payout we make, so it
 * is deliberately conservative rather than clever.
 */
export function weightedStandardError(
  values: readonly number[],
  weights: readonly number[],
): number {
  if (values.length !== weights.length) {
    throw new RangeError('weightedStandardError: length mismatch');
  }
  if (values.length === 0) throw new RangeError('weightedStandardError of empty array');
  if (values.length === 1) return Number.POSITIVE_INFINITY;

  const wm = weightedMean(values, weights);
  let totalW = 0;
  for (const w of weights) totalW += w;

  // Weighted variance of the stratum effects around the pooled estimate.
  let acc = 0;
  for (let i = 0; i < values.length; i++) {
    acc += weights[i]! * (values[i]! - wm) ** 2;
  }
  const weightedVar = acc / totalW;

  // Effective sample size (Kish). Penalises unbalanced strata, as it should.
  let sumW2 = 0;
  for (const w of weights) sumW2 += w * w;
  const nEff = (totalW * totalW) / sumW2;

  return Math.sqrt(weightedVar / Math.max(nEff, 1));
}

/**
 * Linear-interpolated percentile of an UNSORTED array.
 * `p` is expressed 0..100.
 */
export function percentile(xs: readonly number[], p: number): number {
  if (xs.length === 0) throw new RangeError('percentile of empty array');
  if (p < 0 || p > 100) throw new RangeError(`percentile out of range: ${p}`);
  const sorted = [...xs].sort((a, b) => a - b);
  if (sorted.length === 1) return sorted[0]!;

  const rank = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  if (lo === hi) return sorted[lo]!;
  const frac = rank - lo;
  return sorted[lo]! * (1 - frac) + sorted[hi]! * frac;
}

/** Fraction of observations strictly greater than `threshold`. */
export function fractionAbove(xs: readonly number[], threshold: number): number {
  if (xs.length === 0) throw new RangeError('fractionAbove of empty array');
  let count = 0;
  for (const x of xs) if (x > threshold) count++;
  return count / xs.length;
}

/** Pearson correlation. Returns 0 when either series has no variance. */
export function pearson(xs: readonly number[], ys: readonly number[]): number {
  if (xs.length !== ys.length) throw new RangeError('pearson: length mismatch');
  if (xs.length < 2) return 0;
  const mx = mean(xs);
  const my = mean(ys);
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < xs.length; i++) {
    const a = xs[i]! - mx;
    const b = ys[i]! - my;
    num += a * b;
    dx += a * a;
    dy += b * b;
  }
  const den = Math.sqrt(dx * dy);
  return den === 0 ? 0 : num / den;
}

/**
 * Point-biserial correlation between a binary series and a continuous one.
 * Mathematically identical to Pearson with a 0/1 variable, but named for what it
 * means in psychometrics: does getting THIS item right track overall ability?
 */
export function pointBiserial(binary: readonly boolean[], continuous: readonly number[]): number {
  return pearson(
    binary.map((b) => (b ? 1 : 0)),
    continuous,
  );
}

/** Standard normal CDF via Abramowitz & Stegun 7.1.26. Max abs error ~7.5e-8. */
export function normalCdf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-z * z);
  return 0.5 * (1 + sign * y);
}

export function sum(xs: readonly number[]): number {
  let acc = 0;
  for (const x of xs) acc += x;
  return acc;
}
