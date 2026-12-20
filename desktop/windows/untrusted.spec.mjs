import { _electron as electron, expect, test } from '@playwright/test';

/**
 * T021 (079 WP-27): the state a clinic sees first, on Windows.
 *
 * Before anything is installed, this machine's store holds no root for the clinic, so the app must say exactly that - and show the fingerprint of
 * the root it read from the server, which is the value a person compares with `deploy/local/trust-root.sh`. This is the negative the Linux job
 * cannot make: on Linux the store cannot be read at all, so the page says `unknown`, and `untrusted` is a Windows answer.
 *
 * `CLINIC_APP` is the unpacked build (before the install), `CLINIC_FINGERPRINT` the SHA-256 of the certificate the fixture is serving.
 */
const app = process.env.CLINIC_APP;
const fingerprint = process.env.CLINIC_FINGERPRINT;

test('before the install, this build says the root is not trusted, and shows the fingerprint it read', async () => {
  expect(app, 'CLINIC_APP must point at the unpacked build').toBeTruthy();
  expect(fingerprint, 'CLINIC_FINGERPRINT must be the digest of the served certificate').toBeTruthy();

  const application = await electron.launch({ executablePath: app });
  const page = await application.firstWindow();
  await page.waitForLoadState('domcontentloaded');

  await expect(page.locator('#state-untrusted')).toBeVisible();
  await expect(page.locator('#fingerprint')).toHaveText(fingerprint);
  await expect(page.locator('#state-trusted')).toBeHidden();
  // And the button is offered, because there is something to install and nothing is installed yet.
  await expect(page.locator('button:has-text("ثبّت الشهادة")')).toBeVisible();

  await application.close();
});
