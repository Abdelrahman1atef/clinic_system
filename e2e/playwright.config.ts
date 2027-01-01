import { defineConfig, devices } from '@playwright/test';
import { baseUrl } from './env';

/**
 * 026 (US6, R24, FR-036, FR-037): drives the real, built images (`deploy/compose.yaml` +
 * `deploy/compose.e2e.yaml`) through a real browser — never the Vite dev server. `global-setup.ts` brings the
 * stack up and bootstraps the first organisation before any test file runs; `global-teardown.ts` tears it down.
 * Chromium only (R24: localhost is a secure context there, so the `Secure` session cookie still works over
 * plain HTTP — see deploy/compose.e2e.yaml).
 */
export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.ts/,
  // 033: the tour screenshot capture is a release step with its own stack (screens/capture.config.ts), never part of the suite.
  // 079 (#389): and neither is `sites/`, whose specs need a *built static site* and no stack at all - `sites/playwright.config.ts`
  // runs them in their own job. This config would otherwise pick them up by `testMatch` and run them against the stack's base URL,
  // where the landing page does not exist.
  testIgnore: ['screens/**', 'sites/**'],
  fullyParallel: false, // the critical path is one continuous story against one shared organisation
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI
    ? [['./progress-reporter.ts'], ['html', { open: 'never' }], ['github']]
    : [['html', { open: 'never' }], ['list']],
  // #288: a run that hangs has to end by itself, and write the report it already has. #689: the phase budgets in `phases.ts` are
  // the real bound on a stuck run - 3060s today - so this sits above them (65 min) and still leaves the specs room after the
  // setup's worst case; the CI step (70) and job (105) sit above this. Before #689 the order was inverted: 51 minutes of phase
  // budgets under a 30-minute global timeout, so a slow run was killed here before any phase could name itself.
  globalTimeout: 65 * 60_000,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  globalSetup: './global-setup.ts',
  globalTeardown: './global-teardown.ts',
  use: {
    // #40: the stack's host port is chosen per run (env.ts), so the base URL carries it rather than a fixed 80.
    baseURL: baseUrl,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    // A bad selector should fail its own step fast, not silently eat the whole test's budget.
    actionTimeout: 30_000,
    navigationTimeout: 45_000,
  },
  projects: [
    {
      name: 'critical-path',
      testMatch: /critical-path\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      // arabic.spec.ts reuses the Doctor, room and working hours critical-path.spec.ts creates (R24: both
      // specs share the one organisation `global-setup.ts` bootstraps) — `dependencies` guarantees it never
      // runs first, regardless of file enumeration order.
      name: 'arabic',
      testMatch: /arabic\.spec\.ts/,
      dependencies: ['critical-path'],
      use: { ...devices['Desktop Chrome'] },
    },
    {
      // Audit 2026-10-19 (AUD-08): the 027-028 specs matched no project, so `npx playwright test` never ran them. They run
      // last — entitlements changes the bootstrapped clinic's plan and the support session works on the same clinic.
      name: 'platform',
      // T139: the clinic's control screen - it changes the bootstrapped clinic's switches, so it runs with the specs that change the plan.
      testMatch: /(console|entitlements|support-session|control-screen)\.spec\.ts/,
      dependencies: ['arabic'],
      use: { ...devices['Desktop Chrome'] },
    },
    {
      // 044 (audit TST-01): the front desk's day and a person's account — after the platform specs, whose second clinic the
      // clinic chooser needs and whose plan changes are undone by then.
      name: 'journeys',
      testMatch: /(reception|account)\.spec\.ts/,
      dependencies: ['platform'],
      use: { ...devices['Desktop Chrome'] },
    },
    {
      // 079 (#389): the real-viewport spec - the patient hub's actions as a row on a wide screen and folded behind *More* under `md`, which no
      // jsdom test can decide because `client/src/test/test-runtime.ts` removes `matchMedia`. It registers a patient and reads the header, so it
      // runs after `journeys` (the front desk has set the fees) and before the sign-up spec creates the second clinic.
      //
      // **This entry is the test.** A spec that matches no project is a spec `npx playwright test` never runs - the same mistake AUD-08 recorded
      // above, and the one #395 made before this line existed: the first run of this branch reported 22 passed and not one of them was this file.
      // `sites/projects.spec.ts` now fails when a spec file matches no project, so the next one cannot go quiet.
      name: 'viewport',
      testMatch: /viewport\.spec\.ts/,
      dependencies: ['journeys'],
      use: { ...devices['Desktop Chrome'] },
    },
    {
      // A person registering a patient is never told the installation is too busy: the form's own reading of the clinical catalogue stays a handful
      // of requests per opening, and no request of the flow is answered 429. Runs after `viewport` because it registers its own patient through the
      // same screen, and before the clinical journeys, which only read what the journeys before them left.
      name: 'throttle',
      testMatch: /throttle\.spec\.ts/,
      dependencies: ['viewport'],
      use: { ...devices['Desktop Chrome'] },
    },
    {
      // F2 (audit TST-01 follow-up): the doctor's journeys - dermatology (the console gives the clinic the specialty), prescriptions and the
      // bill hand-off. After `journeys` (the front desk has set the fees by then) and `platform` (entitlements restored the plan).
      name: 'clinical-journeys',
      testMatch: /(dermatology|prescriptions|prescriptions-speed|send-bill)\.spec\.ts/,
      dependencies: ['journeys'],
      use: { ...devices['Desktop Chrome'] },
    },
    {
      // 062 (export quality, layer B): the buttons that produce the exports, driven in the built app - file names, report events, the PDF's money figures against the API's,
      // the forced-failure toast. Read-only on what the journeys before it left, so it runs after `clinical-journeys` and before sign-up creates the second clinic.
      name: 'exports-ui',
      testMatch: /exports-ui\.spec\.ts/,
      dependencies: ['clinical-journeys'],
      use: { ...devices['Desktop Chrome'] },
    },
    {
      // F2: self-service sign-up creates a SECOND organisation, so it runs last - nothing after it may assume a single clinic.
      name: 'signup',
      testMatch: /signup\.spec\.ts/,
      dependencies: ['exports-ui'],
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
