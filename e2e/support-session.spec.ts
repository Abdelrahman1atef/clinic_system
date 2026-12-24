// 028 (T108, quickstart steps 6-8): console start -> clinic banner -> a refused save -> the clinic's Owner ends the session.
// The operator is created through the production CLI (as in console.spec.ts); the session is read-only, so a save must be refused.
// Needs the e2e stack (docker compose, see global-setup.ts); not run by unit-test jobs.
import { test, expect } from './helpers/fixtures';
import { signIn } from './helpers/sign-in';
import { CONSOLE_URL, consoleSignIn, stepUpPassword } from './helpers/console';

test('a read-only support session shows the banner, refuses a save, and the Owner ends it', async ({ page, browser, bootstrapInfo }) => {
  test.setTimeout(240_000);
  // The operator signs in to the console (044: the shared e2e operator — helpers/console.ts).
  await consoleSignIn(page);

  // Start a read-only session on the bootstrapped clinic (the clinic's support access defaults to "allowed, with notice").
  await page.goto(`${CONSOLE_URL}/tenants`);
  await page.getByRole('link', { name: bootstrapInfo.orgName }).first().click();
  await page.getByRole('tab', { name: /Support/ }).click();
  await page.getByRole('button', { name: 'Start session' }).first().click();
  await page.getByLabel('Act as').selectOption({ index: 1 });
  await page.getByLabel('Ticket reference').fill('E2E-1');
  await page.getByLabel(/Reason/).fill('Checking the e2e support flow');
  await page.getByRole('dialog').getByRole('button', { name: 'Start session' }).click();
  // #694: the step-up asks for the password again, not a code.
  await page.getByRole('dialog').locator('input[name="password"]').fill(stepUpPassword());
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByText('The session started.')).toBeVisible();

  // Open it: a new tab in the clinic app, with the banner.
  const [clinic] = await Promise.all([page.context().waitForEvent('page'), page.getByRole('button', { name: 'Open' }).first().click()]);
  await expect(clinic.getByText(/Support session:/)).toBeVisible();
  await expect(clinic.getByText(/read-only/)).toBeVisible();

  // A save is refused in a read-only session. 044: the support token lives in the tab's memory only (no cookie, no
  // refresh) — the check reuses the bearer the app itself sends on its next request.
  const bearer = new Promise<string>((resolve) => {
    clinic.on('request', (r) => {
      const header = r.headers()['authorization'];
      if (header?.startsWith('Bearer ') && new URL(r.url()).pathname.startsWith('/api/v1/')) resolve(header);
    });
  });
  await clinic.getByRole('link', { name: 'Patients', exact: true }).first().click();
  const refused = await clinic.request.post(new URL('/api/v1/patients', clinic.url()).toString(), { headers: { Authorization: await bearer }, data: {} });
  expect(refused.status()).toBe(403);

  // The clinic's Owner ends it from Support access.
  const owner = await (await browser.newContext()).newPage();
  await signIn(owner, bootstrapInfo.ownerEmail, bootstrapInfo.ownerPassword, 'en');
  await owner.goto('/admin/support-access');
  await owner.getByRole('button', { name: /End/ }).first().click();
  await expect(owner.getByText(/Ended|ended/).first()).toBeVisible();
});
