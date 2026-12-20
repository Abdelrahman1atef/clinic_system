import { _electron as electron, expect, test } from '@playwright/test';

/**
 * T021 (079 WP-27): the window, on Windows, in the app the installer installed.
 *
 * This is the assertion the whole desktop piece exists for, and the one Linux cannot make: the machine has been through a real NSIS install, the
 * installer's elevated step has put the clinic's root in `LocalMachine\Root`, and the app - launched from `C:\Program Files`, not from a checkout -
 * reads that store, finds the root it was served, and opens the clinic's address by itself.
 *
 * `CLINIC_APP` is the installed executable and `CLINIC_ADDRESS` the address the build compiled in; `window-proof.ps1` sets both.
 */
const app = process.env.CLINIC_APP;
const address = process.env.CLINIC_ADDRESS;

test('the installed app opens on the clinic address, with the root trusted', async () => {
  expect(app, 'CLINIC_APP must point at the installed executable').toBeTruthy();
  expect(address, 'CLINIC_ADDRESS must be the address this build compiled in').toBeTruthy();

  const application = await electron.launch({ executablePath: app });
  const page = await application.firstWindow();
  await page.waitForLoadState('domcontentloaded');

  // The certificate page first - it is where the window always starts - and then, because this machine trusts the root, the clinic's own address
  // without anybody clicking. A build whose store read said "untrusted" stays on that page and fails here, which is the point.
  await expect.poll(() => page.url(), { timeout: 90000 }).toContain(new URL(address).host);
  await expect(page.locator('#clinic-page')).toBeVisible();
  await expect(page.locator('#served')).toContainText('served over https');

  await application.close();
});
