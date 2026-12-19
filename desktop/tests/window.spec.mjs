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

test('a link to another origin does not move the window, and is handed to the system browser', async () => {
  compile('https://clinic.local');
  const app = await electron.launch({
    args: [path.join(root, 'src', 'main.js')],
    // Nothing should reach a real browser here: the hand-off is recorded where the shell makes it, and this only keeps the app from spawning
    // `xdg-open` on a machine that has one.
    env: { ...process.env, BROWSER: '/bin/true' },
  });
  // The boundary is the operating system's, and it is the shell's side of it that this test owns: record every call the app makes to open a URL,
  // then let the real call fail quietly on a machine with no browser. Depending on `xdg-open` and a stub script instead made this a test of the
  // runner's desktop stack - three CI runs failed on a missing opener, which says nothing about the shell.
  await app.evaluate(({ shell }) => {
    globalThis.__handed = [];
    const real = shell.openExternal.bind(shell);
    shell.openExternal = async (url) => {
      globalThis.__handed.push(url);
      try {
        return await real(url);
      } catch {
        return undefined;
      }
    };
  });

  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  const before = page.url();

  // The common path in a web app: `target="_blank"`, a lab's portal or a supplier's site. It asks for a new window, the shell denies that, and the
  // address goes to the operating system's browser.
  const denied = await page.evaluate(() => window.open('https://lab.example/portal') === null);
  expect(denied).toBe(true);
  await expect.poll(() => app.evaluate(() => globalThis.__handed), { timeout: 30000 }).toContain('https://lab.example/portal');
  expect(app.windows().length).toBe(1);

  // The other path: a navigation the page starts itself. The window must not move - that is the rule, and it is asserted without depending on
  // anything outside the shell.
  await page.evaluate(() => {
    location.href = 'https://lab.example/in-place';
  });
  await page.waitForTimeout(1500);
  expect(page.url()).toBe(before);
  expect(app.windows().length).toBe(1);

  // A scheme the operating system must never be handed: `file://` opens whatever it names.
  await page.evaluate(() => {
    window.open('file:///etc/passwd');
  });
  await page.waitForTimeout(500);
  const handed = await app.evaluate(() => globalThis.__handed);
  expect(handed).not.toContain('file:///etc/passwd');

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
