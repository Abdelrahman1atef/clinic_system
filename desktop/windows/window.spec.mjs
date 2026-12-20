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

/**
 * The hand-off, on Windows, in the app the installer installed.
 *
 * The window opens on the clinic's address and nothing else; a link that is not the clinic's leaves for the system browser. What this proves is the
 * part the app owns: the exact address reaches the operating system's opener, from a page served over https by the clinic's own Caddy, in the
 * installed app. What it does not prove is the step after that - that Windows launches a browser at all - because a runner has no browser to hand
 * the address to, so the opener is replaced with a recorder here. That is a stub, and it is said out loud rather than left for a reader to assume the
 * far side was observed.
 */
const OUTSIDE = 'https://outside.test:8443/outside-target?from=the-window';

test('an outside link reaches the system opener as the exact address, and a same-origin one does not', async () => {
  expect(app, 'CLINIC_APP must point at the installed executable').toBeTruthy();
  expect(address, 'CLINIC_ADDRESS must be the address this build compiled in').toBeTruthy();

  const application = await electron.launch({ executablePath: app });
  try {
    // The recorder goes in before anything is clicked, and the marker is read back. A stub that silently failed to take would leave an empty
    // recording, which is indistinguishable from "nothing was handed over" - so the absence has to fail here rather than pass down there.
    const stubTook = await application.evaluate(({ shell }) => {
      const handed = [];
      globalThis.__handed = handed;
      const recorder = (url) => {
        handed.push(url);
        return Promise.resolve();
      };
      recorder.clinicHandoffRecorder = true;
      shell.openExternal = recorder;
      return shell.openExternal.clinicHandoffRecorder === true;
    });
    expect(stubTook, 'the recorder must be the app\'s openExternal before the click').toBe(true);

    const page = await application.firstWindow();
    await page.waitForLoadState('domcontentloaded');

    // The same page as the test above, asserted again rather than inherited: a link that reaches the opener from a dev server, a browser, or an
    // unpackaged build proves nothing about the thing a clinic runs.
    await expect.poll(() => page.url(), { timeout: 90000 }).toContain(new URL(address).host);
    await expect(page.locator('#clinic-page')).toBeVisible();
    await expect(page.locator('#served')).toContainText('served over https by Caddy');
    expect(new URL(page.url()).protocol).toBe('https:');

    // The rule is not "any click opens a browser", so the same-origin half comes first, and it is a real click on a real link in the page Caddy
    // serves: the window must follow it. Both clicks pass `noWaitAfter` - one of the two navigations is cancelled on purpose by the app, and
    // Playwright's default wait for it never returns. The first run of this test timed out at 30 seconds after the outside click had already done
    // its work; the second timed out before the next click could even be attempted, because the cancelled navigation was still pending. What the
    // click did is asserted below by the address bar rather than by the wait.
    await page.click('#inside', { noWaitAfter: true });
    await expect.poll(() => page.url(), { timeout: 30000 }).toContain('from=inside');
    // Nothing was handed over for a link inside the clinic's own origin.
    await expect.poll(() => application.evaluate(() => globalThis.__handed.length), { timeout: 30000 }).toBe(0);

    await page.click('#outside', { noWaitAfter: true });

    // The exact address, character for character - scheme, host, port, path, query. "Something was opened" is the failure this refuses: a hand-off
    // that passes about:blank, a relative path, or the clinic's address itself is a clinic clicking a link that does nothing.
    await expect.poll(() => application.evaluate(() => globalThis.__handed.length), { timeout: 30000 }).toBe(1);
    expect(await application.evaluate(() => globalThis.__handed)).toEqual([OUTSIDE]);
    // And the window did not move to it: the address was handed over, not followed.
    expect(page.url()).toContain('from=inside');
  } finally {
    await application.close();
  }
});
