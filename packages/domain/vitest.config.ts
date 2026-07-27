import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      include: ['src/**/*.ts'],
      exclude: [
        'src/**/*.test.ts',
        'src/**/index.ts',
        'src/types.ts',
        // The eval harnesses are executables, not library code. They are
        // verified by being RUN in CI — `pnpm eval` gates on predictive
        // validity and `pnpm compare` on the v1/v2 result — which is a stronger
        // check than line coverage would be. Counting them here would let a
        // large uncovered CLI drag the library's real coverage down, or tempt
        // us to lower the threshold.
        'src/eval/**',
      ],
      thresholds: {
        lines: 80,
        functions: 80,
        branches: 75,
        statements: 80,
      },
    },
  },
});
