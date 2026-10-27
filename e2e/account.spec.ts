// 044 (MVP v1.42 §6 rules 22 and 28–33; audit 2026-10-25 TST-01): a person's account against the real built images —
// the Owner's second factor (a wrong code refused, a recovery code accepted once) and one person in two clinics
// choosing one at sign-in and switching to the other from the user menu. Runs after the platform specs: the second
// clinic is the one the console spec creates.
import { test, expect } from './helpers/fixtures';
import { factorOf, signOut } from './helpers/sign-in';
import { psql } from './helpers/cli';

const RECEPTIONIST = { email: 'reception@e2e.clinic.test', password: 'Frontdesk-E2e-1Aa!' };
const SECOND_CLINIC = { slug: 'e2e-second-clinic', name: 'E2E Second Clinic' };

test.describe.serial('accounts', () => {
  test('the second factor: a wrong code is refused, a recovery code works once', async ({ page, bootstrapInfo }) => {
    const factor = factorOf(bootstrapInfo.ownerEmail);
    expect(factor?.recovery.length).toBeGreaterThan(0);
    const recovery = factor!.recovery[0];
    const toCodeStep = async () => {
      await page.goto('/login');
      await page.locator('input[name="email"]').fill(bootstrapInfo.ownerEmail);
      await page.locator('input[name="password"]').fill(bootstrapInfo.ownerPassword);
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(page.getByLabel('Authenticator code')).toBeVisible();
    };

    await toCodeStep();
    await page.getByLabel('Authenticator code').fill('000000');
    await page.getByRole('button', { name: 'Verify and sign in' }).click();
    await expect(page.locator('[role="alert"], [aria-invalid="true"]').first()).toBeVisible();
    await expect(page).toHaveURL(/\/login/);

    await page.getByRole('button', { name: 'Use a recovery code' }).click();
    await page.getByLabel('Recovery code').fill(recovery);
    await page.getByRole('button', { name: 'Verify and sign in' }).click();
    await page.waitForURL((url) => !url.pathname.startsWith('/login'));
    await signOut(page);

    // Each recovery code works once.
    await toCodeStep();
    await page.getByRole('button', { name: 'Use a recovery code' }).click();
    await page.getByLabel('Recovery code').fill(recovery);
    await page.getByRole('button', { name: 'Verify and sign in' }).click();
    await expect(page.locator('[role="alert"], [aria-invalid="true"]').first()).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test('one person in two clinics chooses one at sign-in and switches to the other', async ({ page, bootstrapInfo }) => {
    // The console has no screen that adds a known person to a second clinic (an invitation link travels by e-mail, which
    // the e2e stack does not deliver) — the membership is written directly, as an accepted invitation would leave it.
    psql(
      `insert into users (id, organization_id, branch_id, identity_id, email, password_hash, first_name, last_name, status, updated_at) ` +
        `select gen_random_uuid(), o.id, b.id, u.identity_id, u.email, u.password_hash, u.first_name, u.last_name, 'active', now() ` +
        `from organizations o join branches b on b.organization_id = o.id join users u on u.email = '${RECEPTIONIST.email}' and u.organization_id <> o.id ` +
        `where o.slug = '${SECOND_CLINIC.slug}' and not exists (select 1 from users m where m.organization_id = o.id and m.email = u.email) ` +
        `order by b.created_at limit 1`,
    );
    psql(
      `insert into user_roles (organization_id, user_id, role_id) select o.id, m.id, r.id from organizations o ` +
        `join users m on m.organization_id = o.id and m.email = '${RECEPTIONIST.email}' ` +
        `join roles r on r.organization_id = o.id and r.slug = 'receptionist' where o.slug = '${SECOND_CLINIC.slug}' on conflict do nothing`,
    );
    // MVP §6 rule 29: the clinic last opened opens straight away — the chooser is for a person with no last clinic yet
    // (as after accepting an invitation, before signing in again).
    psql(`update identities set last_membership_id = null where email = '${RECEPTIONIST.email}'`);

    await page.goto('/login');
    await page.locator('input[name="email"]').fill(RECEPTIONIST.email);
    await page.locator('input[name="password"]').fill(RECEPTIONIST.password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    const clinics = page.getByRole('list', { name: 'Your clinics' });
    await expect(clinics).toBeVisible();
    await expect(clinics.getByRole('button')).toHaveCount(2);
    await clinics.getByRole('button', { name: new RegExp(SECOND_CLINIC.name) }).click();
    await page.waitForURL((url) => !url.pathname.startsWith('/login'));

    const switchList = async () => {
      await page.getByRole('banner').locator('button[aria-haspopup="dialog"]').last().click();
      await page.getByRole('button', { name: 'Switch clinic' }).click();
      const dialog = page.getByRole('dialog', { name: 'Switch clinic' });
      await expect(dialog).toBeVisible();
      return dialog;
    };
    let dialog = await switchList();
    await expect(dialog.getByRole('button', { name: new RegExp(SECOND_CLINIC.name) })).toHaveAttribute('aria-current', 'true');
    await dialog.getByRole('button', { name: new RegExp(bootstrapInfo.orgName) }).click();
    await page.waitForURL((url) => !url.pathname.startsWith('/login'));
    await page.waitForLoadState('networkidle');

    dialog = await switchList();
    await expect(dialog.getByRole('button', { name: new RegExp(bootstrapInfo.orgName) })).toHaveAttribute('aria-current', 'true');
  });
});
