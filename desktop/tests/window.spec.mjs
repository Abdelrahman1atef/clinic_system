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

/**
 * A stand-in for the system browser: it writes the URL it was handed to a file, and exits.
 *
 * The assertion is that the link reached the system opener, and this is the only place in the product where that can be observed without a
 * browser. It is reached through `xdg-open`, so the machine needs `xdg-utils` - the CI job installs it, and without it `shell.openExternal` fails
 * for a reason that has nothing to do with the shell, which is how the first two runs of this test failed.
 */
function stubBrowser() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-opener-'));
  const script = path.join(directory, 'browser.sh');
  const log = path.join(directory, 'opened.txt');
  fs.writeFileSync(script, `#!/bin/sh\nprintf '%s\\n' "$@" >> '${log}'\n`, { mode: 0o755 });
  return { script, log };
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

test('a link to another origin does not move the window, and is handed to the system browser', async () => {
  compile('https://clinic.local');
  const browser = stubBrowser();
  const app = await electron.launch({
    args: [path.join(root, 'src', 'main.js')],
    env: { ...process.env, BROWSER: browser.script },
  });
  // The app's own account of what it did, kept for the failure message: "handed ... to the system browser" or the reason the opener refused.
  const output = [];
  app.process().stdout.on('data', (chunk) => output.push(String(chunk)));
  app.process().stderr.on('data', (chunk) => output.push(String(chunk)));
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  const before = page.url();

  // The common path in a web app: `target="_blank"`, a lab's portal or a supplier's site. It asks for a new window, the shell denies that, and the
  // address goes to the system opener - which is the stub, and the file is the proof that it arrived.
  const denied = await page.evaluate(() => window.open('https://lab.example/portal') === null);
  expect(denied).toBe(true);
  try {
    await expect
      .poll(() => (fs.existsSync(browser.log) ? fs.readFileSync(browser.log, 'utf8') : ''), { timeout: 30000 })
      .toContain('https://lab.example/portal');
  } catch (error) {
    // The opener is the environment's, so a failure here has to say what the app said and what it tried: without that, "the file is empty" is
    // the same message for a missing `xdg-open`, a rejected `BROWSER`, and a hand-off that never happened.
    throw new Error(`${error.message}\n\n--- what the app said ---\n${output.join('')}\n--- window ---\n${page.url()}`);
  }
  expect(app.windows().length).toBe(1);

  // The other path: a navigation the page starts itself. The window must not move - that is the rule, and it is asserted without depending on
  // anything the app writes, so a runner that swallows the opener still fails this only if the guard is wrong.
  await page.evaluate(() => {
    location.href = 'https://lab.example/in-place';
  });
  await page.waitForTimeout(1500);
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
