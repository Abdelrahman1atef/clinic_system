import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The kit is plain React + TypeScript: esbuild's automatic JSX runtime is all the tests need.
  esbuild: { jsx: 'automatic' },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['test/setup.ts'],
    css: false,
    include: ['test/**/*.test.{ts,tsx}'],
    testTimeout: 15000,
  },
});
