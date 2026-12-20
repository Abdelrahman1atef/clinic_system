import { _electron as electron, expect, test } from '@playwright/test';

/**
 * T021 (079 WP-27): the clinic's server is not answering.
 *
 * The installer's trust step has a state for this - it retries, gives up, exits non-zero and lets the install carry on - and until now nothing had
 * run it. This is the app's half of that state: with no certificate readable, the page says so, offers no install (there is nothing to install),
 * and claims nothing about trust.
 *
 * `CLINIC_APP` is the installed executable, `CLINIC_ADDRESS` the compiled address with nothing listening on it.
 */
const app = process.env.CLINIC_APP;

test('with the server down, the page says so and offers no install', async () => {
  expect(app, 'CLINIC_APP must point at the installed executable').toBeTruthy();

  const application = await electron.launch({ executablePath: app });
  const page = await application.firstWindow();
  await page.waitForLoadState('domcontentloaded');

  await expect(page.locator('#state-unreachable')).toBeVisible({ timeout: 60000 });
  await expect(page.locator('#state-untrusted')).toBeHidden();
  await expect(page.locator('#state-trusted')).toBeHidden();
  await expect(page.locator('button:has-text("ثبّت الشهادة")')).toBeHidden();

  await application.close();
});
