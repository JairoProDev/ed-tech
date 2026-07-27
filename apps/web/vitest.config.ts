import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
  },
  resolve: {
    // The source uses extensionless-safe `.js` specifiers so the same files
    // typecheck under NodeNext and compile under Next's bundler. Vitest resolves
    // from source, so it needs the same mapping.
    extensions: ['.ts', '.tsx', '.js', '.json'],
    alias: [{ find: /^(\.{1,2}\/.*)\.js$/, replacement: '$1' }],
  },
});
