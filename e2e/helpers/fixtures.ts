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
 * #448: every print now shows the document first, in a modal, and the print is asked for from there. A spec that prints and then clicks
 * something behind it waits out the 30 s click timeout instead, because the dialog covers the button - that is what prescriptions.spec.ts
 * and prescriptions-speed.spec.ts did on the first run after the preview landed. Waiting for the frame and then closing keeps the preview
 * part of what those specs prove (the document really was shown) without leaving it in the way of the next step.
 */
export async function closePreview(page: import('@playwright/test').Page) {
  await baseExpect(page.getByTestId('print-preview-frame')).toBeVisible({ timeout: 60_000 });
  await closeDialog(page);
}
