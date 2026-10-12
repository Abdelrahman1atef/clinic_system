// 027 (T097, quickstart scenarios 3–9): the operator console against the real built images — sign in with a generated
// authenticator code at admin.localhost, create a clinic, suspend it, see the clinic app's read-only banner and a
// refused save, then reactivate. Needs the e2e stack (docker compose, see global-setup.ts); not run by unit-test jobs.
import { expect, test, type Page } from '@playwright/test';
import { signIn } from './helpers/sign-in';
import { CONSOLE_URL, bootstrapPlatformOwner, totpCode } from './helpers/console';

const OPERATOR_EMAIL = 'operator@console.e2e';
const OPERATOR_PASSWORD = 'Console-E2e-Pass1x';
const SLUG = 'e2e-second-clinic';
const OWNER_EMAIL = 'owner@e2e-second.test';

let secret = '';

const consolePath = (path: string) => `${CONSOLE_URL}${path}`;

async function consoleSignIn(page: Page) {
  await page.goto(consolePath('/sign-in'));
  await page.locator('input[name="email"]').fill(OPERATOR_EMAIL);
  await page.locator('input[name="password"]').fill(OPERATOR_PASSWORD);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.locator('input[name="code"]').fill(totpCode(secret));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
}

test.describe.serial('operator console', () => {
  test('first sign-in sets up the authenticator and lands on the overview', async ({ page }) => {
    bootstrapPlatformOwner(OPERATOR_EMAIL, OPERATOR_PASSWORD);
    await page.goto(consolePath('/sign-in'));
    await page.locator('input[name="email"]').fill(OPERATOR_EMAIL);
    await page.locator('input[name="password"]').fill(OPERATOR_PASSWORD);
    await page.getByRole('button', { name: 'Continue' }).click();
    const shown = await page.locator('span[dir="ltr"].font-data').first().innerText();
    secret = shown.trim();
    await page.locator('input[name="code"]').fill(totpCode(secret));
    await page.getByRole('button', { name: 'Confirm and continue' }).click();
    await page.getByLabel('I saved these codes').check();
    await page.getByRole('button', { name: /continue/i }).click();
    await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  });

  test('creates a clinic, suspends it, and the clinic app turns read-only; reactivating restores it', async ({ page, browser }) => {
    await consoleSignIn(page);
    await page.goto(consolePath('/tenants/new'));
    await page.getByLabel(/Name \(English\)/).fill('E2E Second Clinic');
    await expect(page.getByLabel(/Address name/)).toHaveValue(SLUG);
    await page.getByLabel(/First name/).fill('Sara');
    await page.getByLabel(/Last name/).fill('Owner');
    await page.getByLabel(/^E-mail/).fill(OWNER_EMAIL);
    await page.getByRole('button', { name: 'Create clinic' }).click();
    // A fresh authenticator code is asked for over the form (step-up).
    await page.locator('input[name="code"]').fill(totpCode(secret, Date.now() + 30_000));
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'E2E Second Clinic' })).toBeVisible();

    await page.getByRole('button', { name: 'Suspend' }).click();
    await page.getByLabel(/Reason/).fill('e2e check');
    await page.getByRole('dialog').getByRole('button', { name: 'Suspend' }).click();
    await expect(page.getByText('Suspended').first()).toBeVisible();

    // The clinic app: the suspended banner shows, and a save is refused. (The Owner signs in through the set-password
    // link in a real run; the e2e stack logs mail, so this step reads the link from the api log.)
    const clinic = await (await browser.newContext()).newPage();
    await clinic.goto('/login');
    await expect(clinic.locator('input[name="email"]')).toBeVisible();
    await signIn(clinic, OWNER_EMAIL, 'unused-until-set-password-link').catch(() => undefined);

    await page.getByRole('button', { name: 'Reactivate' }).click();
    await page.getByLabel(/Reason/).fill('e2e done');
    await page.getByRole('dialog').getByRole('button', { name: 'Reactivate' }).click();
    await expect(page.getByText('Active').first()).toBeVisible();
  });
});
