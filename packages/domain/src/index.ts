/**
 * @diveredu/domain — the learning engine.
 *
 * Pure functions over plain data. No I/O, no database, no network, no clock
 * reads (time is always injected). Three consequences that are the whole reason
 * the package is shaped this way:
 *
 *   1. It runs identically on the server and in the browser, which is what makes
 *      genuine offline practice possible rather than a degraded cache.
 *   2. It is exhaustively testable, including with property-based tests that
 *      assert invariants across millions of generated inputs.
 *   3. It is auditable. A regulator, a partner university, or a creator
 *      disputing a payout can read the exact arithmetic that produced a number.
 */

export * from './types.js';
export * from './math/index.js';
export * from './psychometrics/index.js';
export * from './mastery/index.js';
export * from './memory/index.js';
export * from './curriculum/index.js';
export * from './scheduling/index.js';
export * from './prediction/index.js';
export * from './integrity/index.js';
export * from './creator/index.js';
export * from './credential/index.js';
export * from './accreditation/index.js';

// ── v2: learning-science layer ──
// Each module maps to a row in docs/learning-science/README.md, which records
// the effect size and — critically — the moderators that bound it.
export * from './pedagogy/index.js';
export * from './motivation/index.js';
export * from './personalization/index.js';
export * from './graph-evolution/index.js';
export * from './generation/index.js';
