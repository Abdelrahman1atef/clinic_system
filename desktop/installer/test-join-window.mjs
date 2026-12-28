/**
 * Where the installed shell opens, given the record the join wrote - the claim the installer's job could not make until now.
 *
 * T029 (079 WP-06). `desktop/src/address.js` resolves the address in one order: **the record the join wrote**, then the address the build compiled
 * in, and a refusal when there is neither. A host installation only ever exercises the second. This launches the app that a workstation installed
 * and asks the first question directly: does the window reach the address in `clinic-address.json`, and does it refuse to fall back to the compiled
 * one when the recorded address is not answering?
 *
 * Two modes, and the second is the trust property:
 *
 *   `reach`  the record names an address that answers - the window must reach **that origin**, not the compiled one.
 *   `avoid`  the record names an address that answers nothing - the window must **not** end up on the compiled origin, **and the person must be told
 *            why**. Falling back would mean a workstation whose clinic is unreachable silently opens a different clinic's address; a blank window would
 *            mean they cannot tell a dead clinic from a broken install, which is the state this product has already put a person in once.
 *
 * The origins are passed in rather than read here, so the caller can assert they differ before it starts: if the compiled and recorded addresses were
 * the same string, `reach` would pass on a build that ignored the record entirely.
 *
 * Environment: APP (the installed executable), MODE (reach|avoid), EXPECT_ORIGIN, FORBID_ORIGIN, TIMEOUT_MS, and optionally PAGE_TEXT (a string the
 * loaded page must contain). Prints one `WINDOW ...` line and exits 0 when the claim holds, 1 otherwise.
 */
import { _electron as electron } from '@playwright/test';

const app = process.env.APP;
const mode = (process.env.MODE || 'reach').toLowerCase();
const expectOrigin = process.env.EXPECT_ORIGIN || '';
const forbidOrigin = process.env.FORBID_ORIGIN || '';
const pageText = process.env.PAGE_TEXT || '';
// The app's own marker for "I cannot reach the clinic" (`desktop/ui`, and what `windows/unreachable.spec.mjs` asserts). Named by the caller rather than
// hard-coded here, so this file says how to check and the driver says what it expects.
const expectSelector = process.env.EXPECT_SELECTOR || '';
const timeoutMs = Number(process.env.TIMEOUT_MS || 90000);

const fail = (message) => {
  console.log(`WINDOW ${mode}: FAILED - ${message}`);
  process.exit(1);
};

if (!app) fail('APP is not set: this needs the executable the workstation installed');
if (mode === 'reach' && !expectOrigin) fail('EXPECT_ORIGIN is not set: a reach check with no origin would pass on anything');
if (mode === 'avoid' && !forbidOrigin) fail('FORBID_ORIGIN is not set: an avoid check with no origin would pass on anything');
if (mode === 'reach' && expectOrigin === forbidOrigin) {
  fail(`the recorded and compiled origins are the same (${expectOrigin}), so this check cannot tell the two apart`);
}

const originOf = (url) => {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
};

let application;
try {
  application = await electron.launch({ executablePath: app });
  const page = await application.firstWindow();
  await page.waitForLoadState('domcontentloaded');

  const deadline = Date.now() + timeoutMs;
  let lastUrl = '';
  let verdict = '';
  while (Date.now() < deadline) {
    lastUrl = page.url();
    const origin = originOf(lastUrl);
    if (mode === 'reach' && origin === expectOrigin) {
      verdict = 'reached';
      break;
    }
    // The failure this mode exists for: the app went to the compiled address instead of the one it was given.
    if (mode === 'avoid' && origin === forbidOrigin) {
      verdict = 'fell-back';
      break;
    }
    await page.waitForTimeout(500);
  }

  if (verdict === '' && mode === 'reach') {
    fail(`the window never reached ${expectOrigin} within ${timeoutMs}ms; it was on "${lastUrl}"`);
  }
  if (verdict === 'fell-back') {
    fail(`the window fell back to the compiled origin ${forbidOrigin} instead of using the recorded address (it was on "${lastUrl}")`);
  }

  if (mode === 'reach' && pageText) {
    const text = await page.locator('body').innerText().catch(() => '');
    if (!text.includes(pageText)) fail(`the window reached ${expectOrigin} but its page does not say "${pageText}"`);
  }

  // The second half of `avoid`: a person has to be able to tell what is wrong. Waited for rather than sampled, because a cold start on a runner took
  // thirteen seconds on the reach side - and if it does not arrive, the page's own words are printed so the next reader knows what was on the screen
  // instead of being told only that a selector was missing.
  let sawState = 'not asked for';
  if (mode === 'avoid' && expectSelector) {
    const arrived = await page
      .locator(expectSelector)
      .waitFor({ state: 'visible', timeout: timeoutMs })
      .then(() => true)
      .catch(() => false);
    const body = await page.locator('body').innerText().catch(() => '');
    if (!arrived) {
      fail(`the window did not show ${expectSelector} within ${timeoutMs}ms; it was on "${page.url()}" and the page said: ${JSON.stringify(body.slice(0, 300))}`);
    }
    sawState = expectSelector;
  }

  const finalUrl = page.url();
  // URL.origin for about:blank is the string "null", which reads like a bug in the check rather than a fact about the window. Say about:blank.
  const rawOrigin = originOf(finalUrl);
  const where = rawOrigin && rawOrigin !== 'null' ? rawOrigin : (finalUrl === 'about:blank' || finalUrl === '' ? 'about:blank' : finalUrl);
  console.log(`WINDOW ${mode}: PASS - the window is on ${where} (recorded ${expectOrigin || '-'}, compiled ${forbidOrigin || '-'}, showed ${sawState})`);
  await application.close();
  process.exit(0);
} catch (error) {
  if (application) await application.close().catch(() => {});
  fail(`${error.message}`);
}
