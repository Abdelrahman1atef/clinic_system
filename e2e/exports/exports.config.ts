import { defineConfig } from '@playwright/test';

/**
 * 062 export harness, layer A: run from e2e/ -
 *   npx playwright test -c exports/exports.config.ts [--update-snapshots]
 * No docker, no database, no app: the PDFs are built by `build/run-build.mjs` in the global setup. The HTML report (exports/report) shows every export's page-1 image per language.
 */
export default defineConfig({
  testDir: '.',
  testMatch: /(exports|sequence)\.spec\.ts/,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  globalSetup: './global-setup.ts',
  reporter: [['list'], ['html', { outputFolder: 'report', open: 'never' }]],
  // one folder of approved page-1 images, the same on every platform the harness runs on (the engine that draws them is pinned by the Playwright version)
  snapshotPathTemplate: '{testDir}/__snapshots__/{arg}{ext}',
  use: {
    // the new headless mode ships Chromium's built-in PDF viewer (the old headless shell has none)
    channel: 'chromium',
    colorScheme: 'light',
    locale: 'en',
  },
});
