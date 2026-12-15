// 026 (US6, R24, FR-036/FR-037): the one `test` every spec imports — attaches the console guard to every page
// automatically (so a spec fails on a CSP violation or an uncaught error even without asserting on it) and
// exposes the Owner credentials `global-setup.ts` created.
import { test as base, expect as baseExpect } from '@playwright/test';
import fs from 'node:fs';
import { bootstrapInfoPath, type BootstrapInfo } from '../env';
import { installConsoleGuard } from './console-guard';

export const test = base.extend<{ bootstrapInfo: BootstrapInfo }>({
  bootstrapInfo: async ({}, use) => {
    const info = JSON.parse(fs.readFileSync(bootstrapInfoPath, 'utf8')) as BootstrapInfo;
    await use(info);
  },

  page: async ({ page }, use) => {
    const guard = installConsoleGuard(page);
    await use(page);
    guard.assertNoViolations();
  },
});

export { expect } from '@playwright/test';

/**
 * 044: closes the open dialog the way a keyboard user does (Escape — the native <dialog> cancel). Toasts render inside the
 * open dialog (top layer) with a "Close" of their own and can cover the footer's *Close* (bottom-left in Arabic), so a
 * click on "the Close button" could dismiss the toast and leave the dialog over the next step.
 */
export async function closeDialog(page: import('@playwright/test').Page) {
  await page.getByRole('dialog').last().focus();
  await page.keyboard.press('Escape');
  await baseExpect(page.getByRole('dialog')).toHaveCount(0);
}

/**
 * 044: the same overlap, for a button that has to be clicked rather than escaped past. A toast sits in the top layer
 * above an open dialog and, while it is there, Playwright cannot click the footer button underneath it — the click
 * retries for its whole timeout and the step fails with the button "visible, enabled and stable". A toast also pauses
 * its own 4-second timer while the pointer is near it, so waiting for it to expire is not reliable: close it instead.
 *
 * Call this before any click that follows a save in the same dialog.
 */
export async function waitForToasts(page: import('@playwright/test').Page) {
  const toasts = page.locator('[data-app-chrome][role="status"] [data-variant]');
  for (let attempt = 0; attempt < 5 && (await toasts.count()) > 0; attempt += 1) {
    await toasts.first().getByRole('button', { name: 'Close' }).click({ force: true }).catch(() => undefined);
    await page.waitForTimeout(100);
  }
  await baseExpect(toasts).toHaveCount(0, { timeout: 10_000 });
}

/**
 * Clicks a button that a toast may cover. `waitForToasts` clears what is already there, but a toast can also appear
 * between that check and the click (a save finishing late), so the click gets one retry after clearing again rather
 * than spending its whole timeout being intercepted.
 */
export async function clickThroughToasts(page: import('@playwright/test').Page, target: import('@playwright/test').Locator) {
  await waitForToasts(page);
  try {
    await target.click({ timeout: 5_000 });
  } catch {
    await waitForToasts(page);
    await target.click();
  }
}
