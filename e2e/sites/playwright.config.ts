import { defineConfig, devices } from '@playwright/test';

/**
 * 079 (#389): the specs that need a *built site* and a real browser, and nothing else — no Docker stack, no API, no database.
 *
 * Its own config because the main `e2e/playwright.config.ts` brings up the whole stack in `globalSetup` for every file it runs,
 * and these two need the opposite: the landing site's static files exactly as `astro build` wrote them, served over HTTP.
 *
 * `reducedMotion: 'no-preference'` is the point of the landing spec. The journey settles every scene at once when the visitor
 * prefers reduced motion, and the jsdom suite removes `Element.prototype.animate` outright — so without this the animated
 * branch runs nowhere.
 */
const port = Number(process.env.SITES_PORT ?? 4399);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL,
    reducedMotion: 'no-preference',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'node serve.mjs',
    url: `${baseURL}/index.html`,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
    stdout: 'pipe',
    stderr: 'pipe',
  },
});
