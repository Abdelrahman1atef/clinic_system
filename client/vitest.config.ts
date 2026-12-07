import { defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from './vite.config'

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'jsdom',
      globals: true,
      // Install fail-fast network and closable BroadcastChannel shims before
      // setup.ts imports preferences, API caches or application modules.
      setupFiles: ['src/test/test-runtime.ts', 'src/test/setup.ts'],
      css: false,
      include: ['src/**/*.test.{ts,tsx}'],
      // userEvent-heavy page tests can exceed 5 s when the whole suite runs in parallel on a loaded machine.
      testTimeout: 15000,
    },
  }),
)
