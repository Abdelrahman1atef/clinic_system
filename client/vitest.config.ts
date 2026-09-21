import { defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from './vite.config'

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'jsdom',
      globals: true,
      setupFiles: ['src/test/setup.ts'],
      css: false,
      include: ['src/**/*.test.{ts,tsx}'],
      // userEvent-heavy page tests can exceed 5 s when the whole suite runs in parallel on a loaded machine.
      testTimeout: 15000,
    },
  }),
)
