import type { Page } from '@playwright/test';

/**
 * Opens an admin list and returns once its rows are on the page, so a `count()` right after it is a count of the real list. `count()` does not wait, and a
 * retry asks this list what the failed attempt already created: an answer read too early sends it to create the row again, and the API refuses with 409.
 *
 * Both waits are needed (#512). The page draws a skeleton row (`.animate-pulse`) while the list loads, so a table row on its own proves nothing. And waiting for
 * the skeleton to leave proves nothing before it has come: the page's code is loaded first, and until then there is no skeleton, which reads as "gone". The
 * list's own response is what says the page got that far.
 */
export async function openAdminList(page: Page, path: string, apiPath: string): Promise<void> {
  const listed = page.waitForResponse((r) => new URL(r.url()).pathname === apiPath && r.request().method() === 'GET');
  await page.goto(path);
  await listed;
  await page.locator('table tbody tr .animate-pulse').first().waitFor({ state: 'detached', timeout: 15_000 });
}
