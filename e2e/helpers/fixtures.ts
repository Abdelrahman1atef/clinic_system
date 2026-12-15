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
 * Waits for the toast region to be empty.
 *
 * This used to force-click each toast's Close in a loop with a sleep between attempts, because a toast covered the
 * dialog footer it lives in and paused its own timer while the pointer was near it - so waiting for it to expire was
 * not reliable and closing it was the only way past. That was a workaround for a component defect: the region took
 * pointer events over its whole 360 px column, and it now takes none, so nothing here needs to clear a toast in order
 * to click past it.
 *
 * What remains is a plain assertion, kept for the steps that want to assert a clean state rather than to get past one.
 */
export async function waitForToasts(page: import('@playwright/test').Page) {
  const toasts = page.locator('[data-app-chrome][role="status"] [data-variant]');
  await baseExpect(toasts).toHaveCount(0, { timeout: 10_000 });
}
