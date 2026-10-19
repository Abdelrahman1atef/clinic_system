import { defineConfig } from '@playwright/test';
import { APP_PORT } from './stack';

/**
 * 033 (MVP v1.28 G31; T015): the tour's screenshot capture — a release step, not part of the e2e suite. Run from e2e/:
 *   DEMO_PASSWORD=<strong> npx playwright test -c screens/capture.config.ts
 * then `npm run screens:encode -w landing`. See docs/operations/public-site.md.
 */
export default defineConfig({
  testDir: '.',
  testMatch: /capture\.spec\.ts/,
  workers: 1,
  timeout: 180_000,
  expect: { timeout: 20_000 },
  reporter: [['list']],
  globalSetup: './stack.ts',
  use: {
    baseURL: `http://localhost:${APP_PORT}`,
    browserName: 'chromium',
    colorScheme: 'light',
    reducedMotion: 'reduce',
    navigationTimeout: 45_000,
  },
});
