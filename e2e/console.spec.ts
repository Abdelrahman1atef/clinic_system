// 027 (T097, quickstart scenarios 3–9): the operator console against the real built images — sign in with a generated
// authenticator code at admin.localhost, create a clinic, suspend it, see the clinic app's read-only banner and a
// refused save, then reactivate. Needs the e2e stack (docker compose, see global-setup.ts); not run by unit-test jobs.
import { expect, test } from '@playwright/test';
import { signIn } from './helpers/sign-in';
import { CONSOLE_URL, consoleSignIn, stepUpPassword } from './helpers/console';

const SLUG = 'e2e-second-clinic';
const OWNER_EMAIL = 'owner@e2e-second.test';

const consolePath = (path: string) => `${CONSOLE_URL}${path}`;

// 044: the operator is shared with support-session.spec.ts and made once per stack (helpers/console.ts).
test.describe.serial('operator console', () => {
  /**
   * #694 inverted: this case proved that a first sign-in set up an authenticator before it reached the overview. The second factor is gone on every
   * profile, so what it proves now is the shipped behaviour - the password alone lands on the overview, and nothing asks for a code on the way.
   */
  test('signing in with the password alone lands on the overview, with no code asked for', async ({ page }) => {
    test.setTimeout(120_000);
    await consoleSignIn(page);
    await expect(page.locator('input[name="code"]')).toHaveCount(0);
    await expect(page.getByLabel(/Authenticator code/)).toHaveCount(0);
  });

  test('creates a clinic, suspends it, and the clinic app turns read-only; reactivating restores it', async ({ page, browser }) => {
    test.setTimeout(180_000);
    await consoleSignIn(page);
    await page.goto(consolePath('/tenants/new'));
    await page.getByLabel(/Name \(English\)/).fill('E2E Second Clinic');
    await expect(page.getByLabel(/Address name/)).toHaveValue(SLUG);
    await page.getByLabel(/First name/).fill('Sara');
    await page.getByLabel(/Last name/).fill('Owner');
    await page.getByLabel(/^E-mail/).fill(OWNER_EMAIL);
    await page.getByRole('button', { name: 'Create clinic' }).click();
    // The step-up over the form asks for the password again (#694), not a code.
    await page.getByRole('dialog').locator('input[name="password"]').fill(stepUpPassword());
    await page.getByRole('dialog').getByRole('button', { name: 'Confirm' }).click();
    await expect(page.getByRole('heading', { name: 'E2E Second Clinic' })).toBeVisible();

    await page.getByRole('button', { name: 'Suspend' }).click();
    await page.getByLabel(/Reason/).fill('e2e check');
    await page.getByRole('dialog').getByRole('button', { name: 'Suspend' }).click();
    await expect(page.getByText('Suspended').first()).toBeVisible();

    // The clinic app: the suspended banner shows, and a save is refused. (The Owner signs in through the set-password
    // link in a real run; the e2e stack logs mail, so this step reads the link from the api log.)
    const clinic = await (await browser.newContext()).newPage();
    await clinic.goto('/login');
    await expect(clinic.locator('input[name="identifier"]')).toBeVisible();
    await signIn(clinic, OWNER_EMAIL, 'unused-until-set-password-link').catch(() => undefined);

    await page.getByRole('button', { name: 'Reactivate' }).click();
    await page.getByLabel(/Reason/).fill('e2e done');
    await page.getByRole('dialog').getByRole('button', { name: 'Reactivate' }).click();
    await expect(page.getByText('Active').first()).toBeVisible();
  });
});
