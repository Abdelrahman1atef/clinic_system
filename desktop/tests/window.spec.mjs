import { _electron as electron, expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';

/**
 * T021 (079 WP-27): the assertion the Tauri shell never had - that a window opens.
 *
 * The Rust shell was compiled in CI and never once ran, so a call that does not exist and a page that renders nothing both shipped green. This
 * test launches the real app, on the address the build step compiled in, and reads the page it shows. It is not a Windows proof: the elevation
 * prompt, the certificate store and the installer are Windows' and are not exercised here. What it proves is that the app starts, that a window
 * appears, and that the page it loads is the certificate page with the right address on it.
 */
const root = path.resolve(import.meta.dirname, '..');

/** Compile an address in, the way a build does - the app reads no other source for it. */
function compile(address) {
  execFileSync(process.execPath, [path.join(root, 'scripts', 'embed-address.mjs')], {
    env: { ...process.env, CLINIC_ADDRESS: address },
    stdio: 'pipe',
  });
}

async function launch() {
  // `BROWSER` points the system opener at a program that exits at once: a CI machine has no browser, and the alternative is xdg-open trying a
  // dozen of them and keeping the app's own exit waiting.
  const app = await electron.launch({ args: [path.join(root, 'src', 'main.js')], env: { ...process.env, BROWSER: '/bin/true' } });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  return { app, page };
}

test('a window opens, on the certificate page, with the address this build was compiled with', async () => {
  compile('https://clinic.local');
  const { app, page } = await launch();

  expect(app.windows().length).toBe(1);
  // The certificate page, loaded from the app's own package - not the clinic's address, which this machine cannot reach and does not trust.
  expect(new URL(page.url()).protocol).toBe('file:');
  await expect(page).toHaveTitle('كيلان كير: شهادة هذا الكمبيوتر');
  await expect(page.locator('#address')).toHaveText('https://clinic.local');

  // No clinic server is running here, so the page says so - and it offers no install, because there is nothing to install.
  await expect(page.locator('#state-unreachable')).toBeVisible();
  await expect(page.locator('#state-untrusted')).toBeHidden();
  await expect(page.locator('#state-trusted')).toBeHidden();
  // Nothing on this machine recorded an install, so nothing claims one.
  await expect(page.locator('#record')).toBeHidden();

  await app.close();
});

test('a record this machine cannot read opens a page that says so, and the app does not die of it', async () => {
  // #1244: the address was resolved while Electron loaded the app, so an unreadable record was an "Uncaught Exception" box with a stack trace in it
  // and no window. This is that machine: `%ProgramData%` of its own, with a directory where the record must be - which is the same "it is there and
  // it cannot be read" a Windows ACL produced on a clinic's workstation, and which every platform can reproduce. The Windows lane owns the ACL half.
  compile('https://clinic.local');
  const programData = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-programdata-'));
  fs.mkdirSync(path.join(programData, 'KelanCare', 'clinic-address.json'), { recursive: true });

  const application = await electron.launch({
    args: [path.join(root, 'src', 'main.js')],
    env: { ...process.env, BROWSER: '/bin/true', ProgramData: programData },
  });
  try {
    const page = await application.firstWindow();
    await page.waitForLoadState('domcontentloaded');

    // One window, the app's own page, and the plain sentence in both languages.
    expect(application.windows().length).toBe(1);
    expect(new URL(page.url()).protocol).toBe('file:');
    await expect(page).toHaveTitle('كيلان كير: تعذّر قراءة العيادة');
    await expect(page.locator('#address-problem')).toBeVisible();
    await expect(page.locator('h1')).toHaveText('هذا الكمبيوتر لم يستطع قراءة العيادة التي ينتمي إليها');
    await expect(page.locator('#detail')).toContainText('record-unreadable');
    // It did not fall back to the address this build compiled in: the page is the app's own, not the clinic's.
    expect(page.url()).toContain('address-problem.html');

    // And the button reaches the shell: the record is still unreadable, so it says nothing has changed rather than appearing to do nothing.
    await page.locator('button').click();
    await expect(page.locator('#retry-note')).toBeVisible();
    await expect(page.locator('#retry-note-en')).toBeVisible();
  } finally {
    await application.close();
    fs.rmSync(programData, { recursive: true, force: true });
  }
});

test('after a retry that succeeds, the window holding the clinic is the one a clean start gives, and it obeys the clinic\'s rule', async () => {
  // #1245's review. The address page refuses every navigation for the life of its `webContents`, because it has no clinic address to compare a link
  // against yet. Loading the certificate page into that same window would carry the rule over: the clinic's app would run in a window where a click
  // on the clinic's own link does nothing, so a machine that recovered by pressing the button would get a clinic that does not answer. The shell
  // replaces the window instead, and this asserts the rule on the window that is left: the clinic's own origin is allowed, and anything else is
  // handed to the system browser without moving it.
  compile('https://clinic.local');
  const programData = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-programdata-'));
  const record = path.join(programData, 'KelanCare', 'clinic-address.json');
  // Unreadable at start-up, so the app opens the address page.
  fs.mkdirSync(record, { recursive: true });

  const application = await electron.launch({
    args: [path.join(root, 'src', 'main.js')],
    env: { ...process.env, BROWSER: '/bin/true', ProgramData: programData },
  });
  try {
    const problem = await application.firstWindow();
    await problem.waitForLoadState('domcontentloaded');
    await expect(problem.locator('#address-problem')).toBeVisible();

    // Somebody repairs the record - the ACL put right, the file restored - and presses the page's one button.
    fs.rmSync(record, { recursive: true, force: true });
    fs.writeFileSync(record, JSON.stringify({ address: 'https://clinic.local', fingerprint: 'AA:BB' }));
    // The shell closes this window the moment the retry succeeds, and Playwright reports a click whose page went away as a closed target. The
    // assertions below are about the window that is left, so that is not a failure here - any other error still is.
    await problem
      .locator('button')
      .click({ noWaitAfter: true })
      .catch((error) => {
        if (!/closed|Target|crash/i.test(String(error))) throw error;
      });

    // The window a clean start opens: the certificate page, in the app's own package, on the address that was just read. Found by what it is showing
    // and not by its position or by a count - the count reaches one while the closed address page is still in `application.windows()`, so index 0 was
    // the handle of the window that had just gone, and every assertion after it reported a closed target.
    const certificatePage = () => application.windows().find((candidate) => !candidate.isClosed() && candidate.url().includes('index.html'));
    await expect.poll(() => certificatePage() !== undefined).toBe(true);
    const page = certificatePage();
    await page.waitForLoadState('domcontentloaded');
    await expect(page).toHaveTitle('كيلان كير: شهادة هذا الكمبيوتر');
    await expect(page.locator('#address')).toHaveText('https://clinic.local');
    // And the address page is gone rather than hidden behind it: one window is what a clean start gives.
    await expect.poll(() => application.windows().filter((candidate) => !candidate.isClosed()).length).toBe(1);

    // The opener is replaced before anything is navigated, so a hand-off is recorded rather than spawned - the same recorder the link test uses.
    const took = await application.evaluate(({ shell }) => {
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
    expect(took, 'the recorder must be the app\'s openExternal before the navigation').toBe(true);

    // The rule is asserted where it is decided rather than where it lands: the app's own `will-navigate` listener was registered first, so by the time
    // this one runs, `defaultPrevented` is the guard's answer. Where the navigation then *ends up* is no use here - the clinic's address has no server
    // behind it in this test, and a failed load leaves the window on `about:blank`, which says nothing about whether it was allowed.
    await application.evaluate(({ BrowserWindow }) => {
      const events = [];
      globalThis.__navigations = events;
      for (const window of BrowserWindow.getAllWindows()) {
        window.webContents.on('will-navigate', (event, url) => events.push({ url, prevented: event.defaultPrevented }));
      }
    });

    // Anything that is not the clinic goes to the system browser and the window stays where it is.
    const before = page.url();
    const outside = 'https://outside.test:8443/after-the-retry';
    await page.evaluate((url) => {
      location.href = url;
    }, outside);
    await expect.poll(() => application.evaluate(() => globalThis.__handed)).toEqual([outside]);
    await expect.poll(() => application.evaluate(() => globalThis.__navigations)).toEqual([{ url: outside, prevented: true }]);
    expect(page.url()).toBe(before);

    // And the clinic's own origin is not prevented. This is the assertion the reused window failed: it refused every navigation, so the clinic could
    // never have loaded in it.
    const clinicUrl = 'https://clinic.local/after-the-retry';
    await page
      .evaluate((url) => {
        location.href = url;
      }, clinicUrl)
      // The window leaves this page as it starts navigating, and Playwright reports the context going away as an error; the event below is the
      // assertion, and it has already been recorded by the time the context dies.
      .catch((error) => {
        if (!/context|closed|Target|crash|navigat/i.test(String(error))) throw error;
      });
    await expect.poll(() => application.evaluate(() => globalThis.__navigations.map((entry) => entry.url))).toEqual([outside, clinicUrl]);
    await expect.poll(() => application.evaluate(() => globalThis.__navigations[1].prevented)).toBe(false);
  } finally {
    await application.close();
    fs.rmSync(programData, { recursive: true, force: true });
  }
});

test('a link that is not the clinic address never gets a window of its own, and never moves this one', async () => {
  compile('https://clinic.local');
  const { app, page } = await launch();
  const before = page.url();

  // A `file://` link, and not an http one, on purpose: this test must not ask the operating system to open anything. A hand-off spawns a child
  // process that inherits the app's stdout, and Playwright's worker then waits on that pipe for the whole teardown budget - on a runner with no
  // browser this test failed twice on that wait rather than on a wrong answer. The http hand-off is the test below, with the opener replaced so
  // no child is spawned, and the decision itself by `decide()` in `tests/address.test.mjs`.
  const denied = await page.evaluate(() => window.open('file:///etc/passwd') === null);
  expect(denied).toBe(true);
  expect(app.windows().length).toBe(1);
  expect(page.url()).toBe(before);

  // The other path: a navigation the page starts itself. The window must not move.
  await page.evaluate(() => {
    location.href = 'file:///etc/passwd';
  });
  await page.waitForTimeout(1500);
  expect(page.url()).toBe(before);
  expect(app.windows().length).toBe(1);

  await app.close();
});

test('a link that is not the clinic address reaches the opener as the exact address, and does not move the window', async () => {
  compile('https://clinic.local');
  const { app, page } = await launch();

  // The opener is replaced before anything is clicked, so no child process is spawned and the http hand-off can be asserted here rather than only
  // where it is written. The marker is read back because a stub that silently failed to take would leave an empty recording, which is
  // indistinguishable from "nothing was handed over".
  const took = await app.evaluate(({ shell }) => {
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
  expect(took, 'the recorder must be the app\'s openExternal before the click').toBe(true);

  const before = page.url();
  const outside = 'https://outside.test:8443/outside-target?from=the-window';
  await page.evaluate((url) => {
    location.href = url;
  }, outside);

  // The exact address, character for character - scheme, host, port, path and query - and not "something was opened".
  await expect.poll(() => app.evaluate(() => globalThis.__handed)).toEqual([outside]);
  // And the window stayed where it was: a link that is not the clinic's is handed over, not followed.
  expect(page.url()).toBe(before);
  expect(app.windows().length).toBe(1);

  await app.close();
});


test('the fingerprint on the page is the SHA-256 of the certificate the clinic server served', async () => {
  // On Windows the store is readable, so this same server answers "untrusted" instead of "unknown"; a Windows job should assert that case.
  test.skip(process.platform === 'win32', 'the store is readable on Windows: the state there is untrusted, not unknown');

  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-ca-'));
  const keyFile = path.join(directory, 'key.pem');
  const certFile = path.join(directory, 'cert.pem');
  execFileSync(
    'openssl',
    ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyFile, '-out', certFile, '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'],
    { stdio: 'pipe' },
  );

  const certificate = fs.readFileSync(certFile, 'utf8');
  const der = Buffer.from(certificate.replace(/-----(BEGIN|END) CERTIFICATE-----/g, '').replace(/\s+/g, ''), 'base64');
  const expected = crypto.createHash('sha256').update(der).digest('hex').toUpperCase().match(/../g).join(':');

  const server = https.createServer({ key: fs.readFileSync(keyFile), cert: certificate }, (request, response) => {
    if (request.url === '/local-ca.crt') {
      response.writeHead(200, { 'content-type': 'application/x-pem-file' });
      response.end(certificate);
      return;
    }
    response.writeHead(404);
    response.end('not found');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    compile(`https://localhost:${port}`);
    const { app, page } = await launch();

    // A root was read over the connection it is meant to make trustworthy, and the page shows its digest - the thing a person compares with
    // `deploy/local/trust-root.sh` on the server.
    await expect(page.locator('#state-unknown')).toBeVisible();
    await expect(page.locator('#fingerprint-unknown')).toHaveText(expected);
    // And it does not claim the machine trusts it: this build cannot read the store, so the answer is unknown, never trusted.
    await expect(page.locator('#state-trusted')).toBeHidden();

    await app.close();
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
