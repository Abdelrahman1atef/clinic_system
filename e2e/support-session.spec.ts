// 028 (T108, quickstart steps 6-8): console start -> clinic banner -> a refused save -> the clinic's Owner ends the session.
// The operator is created through the production CLI (as in console.spec.ts); the session is read-only, so a save must be refused.
// Needs the e2e stack (docker compose, see global-setup.ts); not run by unit-test jobs.
import { test, expect } from './helpers/fixtures';
import { signIn } from './helpers/sign-in';
import { CONSOLE_URL, bootstrapPlatformOwner, totpCode } from './helpers/console';

const OPERATOR_EMAIL = 'operator@support.e2e';
const OPERATOR_PASSWORD = 'Support-E2e-Pass1x';

test('a read-only support session shows the banner, refuses a save, and the Owner ends it', async ({ page, browser, bootstrapInfo }) => {
  test.setTimeout(240_000);
  bootstrapPlatformOwner(OPERATOR_EMAIL, OPERATOR_PASSWORD);

  // The operator signs in to the console (the first sign-in enrols the authenticator).
  await page.goto(`${CONSOLE_URL}/sign-in`);
  await page.locator('input[name="email"]').fill(OPERATOR_EMAIL);
  await page.locator('input[name="password"]').fill(OPERATOR_PASSWORD);
  await page.getByRole('button', { name: 'Continue' }).click();
  const secret = (await page.locator('span[dir="ltr"].font-data').first().innerText()).trim();
  await page.locator('input[name="code"]').fill(totpCode(secret));
  await page.getByRole('button', { name: 'Confirm and continue' }).click();
  await page.getByLabel('I saved these codes').check();
  await page.getByRole('button', { name: /continue/i }).click();
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();

  // Start a read-only session on the bootstrapped clinic (the clinic's support access defaults to "allowed, with notice").
  await page.goto(`${CONSOLE_URL}/tenants`);
  await page.getByRole('link', { name: bootstrapInfo.orgName }).first().click();
  await page.getByRole('tab', { name: /Support/ }).click();
  await page.getByRole('button', { name: 'Start session' }).first().click();
  await page.getByLabel('Choose a staff member').selectOption({ index: 1 });
  await page.getByLabel('Ticket reference').fill('E2E-1');
  await page.getByLabel(/Reason/).fill('Checking the e2e support flow');
  await page.getByRole('dialog').getByRole('button', { name: 'Start session' }).click();
  await page.locator('input[name="code"]').fill(totpCode(secret, Date.now() + 30_000)); // step-up
  await page.keyboard.press('Enter');
  await expect(page.getByText('The session started.')).toBeVisible();

  // Open it: a new tab in the clinic app, with the banner.
  const [clinic] = await Promise.all([page.context().waitForEvent('page'), page.getByRole('button', { name: 'Open' }).first().click()]);
  await expect(clinic.getByText(/Support session:/)).toBeVisible();
  await expect(clinic.getByText(/read-only/)).toBeVisible();

  // A save is refused in a read-only session.
  const refused = await clinic.evaluate(async () => {
    const refresh = await fetch('/api/v1/auth/refresh', { method: 'POST', credentials: 'include', headers: { 'X-Requested-With': 'clinic-web' } });
    const token = (await refresh.json()).data.access_token as string;
    const res = await fetch('/api/v1/patients', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{}' });
    return res.status;
  });
  expect(refused).toBe(403);

  // The clinic's Owner ends it from Support access.
  const owner = await (await browser.newContext()).newPage();
  await signIn(owner, bootstrapInfo.ownerEmail, bootstrapInfo.ownerPassword, 'en');
  await owner.goto('/admin/support-access');
  await owner.getByRole('button', { name: /End/ }).first().click();
  await expect(owner.getByText(/Ended|ended/).first()).toBeVisible();
});
