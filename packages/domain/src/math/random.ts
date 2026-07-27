/**
 * Deterministic pseudo-randomness.
 *
 * Why we never call Math.random() in the engine:
 *
 *  1. Experiment assignment must be REPRODUCIBLE. When we pay a creator a causal
 *     bonus we must be able to re-derive, months later, exactly which learners
 *     landed in the random arm. An auditor (or a creator disputing a payout) can
 *     replay the assignment from (userId, conceptId, epoch) and get the same answer.
 *  2. Monte Carlo exam predictions must be STABLE across a page refresh. A score
 *     forecast that jitters by ±4 points on reload destroys trust in the number
 *     that is the entire product.
 *  3. Tests must be deterministic without mocking globals.
 */

/** SplitMix64-derived 32-bit generator. Fast, good distribution, tiny state. */
export class Rng {
  private state: number;

  constructor(seed: number) {
    // Force to uint32 and avoid the degenerate all-zero state.
    this.state = (seed >>> 0) || 0x9e3779b9;
  }

  /** Uniform in [0, 1). */
  next(): number {
    // mulberry32
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Uniform integer in [0, maxExclusive). */
  nextInt(maxExclusive: number): number {
    if (maxExclusive <= 0) throw new RangeError('nextInt requires maxExclusive > 0');
    return Math.floor(this.next() * maxExclusive);
  }

  /** Standard normal via Box-Muller. */
  nextGaussian(): number {
    let u = 0;
    let v = 0;
    while (u === 0) u = this.next();
    while (v === 0) v = this.next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  pick<T>(xs: readonly T[]): T {
    if (xs.length === 0) throw new RangeError('pick from empty array');
    return xs[this.nextInt(xs.length)]!;
  }

  /** Sample one index proportional to non-negative weights. */
  weightedIndex(weights: readonly number[]): number {
    if (weights.length === 0) throw new RangeError('weightedIndex of empty array');
    let total = 0;
    for (const w of weights) {
      if (w < 0 || !Number.isFinite(w)) throw new RangeError('weightedIndex: invalid weight');
      total += w;
    }
    if (total === 0) return this.nextInt(weights.length);

    let target = this.next() * total;
    for (let i = 0; i < weights.length; i++) {
      target -= weights[i]!;
      if (target <= 0) return i;
    }
    return weights.length - 1;
  }

  /** Fisher-Yates. Returns a new array; the input is not mutated. */
  shuffle<T>(xs: readonly T[]): T[] {
    const out = [...xs];
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.nextInt(i + 1);
      const tmp = out[i]!;
      out[i] = out[j]!;
      out[j] = tmp;
    }
    return out;
  }
}

/**
 * FNV-1a 32-bit. Used to turn stable domain identifiers into a reproducible seed.
 *
 * This is a hash for *determinism*, never for security. Anything security-bearing
 * (device fingerprints, verifier IPs) is hashed server-side with SHA-256 + salt.
 */
export function hashSeed(...parts: readonly string[]): number {
  let h = 0x811c9dc5;
  for (const part of parts) {
    for (let i = 0; i < part.length; i++) {
      h ^= part.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    // Separator so ("ab","c") and ("a","bc") differ.
    h ^= 0x1f;
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Build a generator whose stream is a pure function of the given identifiers. */
export function seededRng(...parts: readonly string[]): Rng {
  return new Rng(hashSeed(...parts));
}
