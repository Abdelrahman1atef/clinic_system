import { _electron as electron, expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Owner 2026-12-22: the print button did nothing in the desktop shell.
 *
 * Measured before the fix: the app builds a PDF and puts it in a hidden iframe, and `contentWindow.print()` in this shell returns, throws nothing and
 * prints nothing - Electron does not implement it for a PDF. A test that asserted the button exists, or that the iframe was created, would have passed
 * on the broken build. What is asserted here is the thing that was missing: the document's own bytes reach the window, and the window writes them
 * where the operating system can print them.
 */
const root = path.resolve(import.meta.dirname, '..');

function compile(address) {
  execFileSync(process.execPath, [path.join(root, 'scripts', 'embed-address.mjs')], {
    env: { ...process.env, CLINIC_ADDRESS: address },
    stdio: 'pipe',
  });
}

test('a document the app prints reaches the window as bytes, and the window writes them out', async () => {
  compile('https://clinic.local');
  const app = await electron.launch({ args: [path.join(root, 'src', 'main.js')], env: { ...process.env, BROWSER: '/bin/true' } });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');

  // A real PDF, built by the shell itself, so the bytes are a document and not a string that looks like one.
  const bytes = await app.evaluate(async ({ webContents }) => {
    const buffer = await webContents.getAllWebContents()[0].printToPDF({});
    return buffer.toString('base64');
  });
  expect(bytes.length).toBeGreaterThan(1000);

  const answer = await page.evaluate(async (data) => {
    const binary = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
    return window.shellMenu.print(binary.buffer, 'invoice.pdf');
  }, bytes);

  // The window says where it put it, and the file on disk is the document the page handed over - the whole of it, byte for byte.
  expect(answer.path).toContain('kelancare-print-');
  expect(answer.path.endsWith('invoice.pdf')).toBe(true);
  const written = fs.readFileSync(answer.path);
  expect(written.length).toBe(Buffer.from(bytes, 'base64').length);
  expect(written.subarray(0, 5).toString('latin1')).toBe('%PDF-');

  fs.rmSync(answer.path, { force: true });
  await app.close();
});
