// 044 (MVP v1.42 §6 rules 22 and 28–33; audit 2026-10-25 TST-01): a person's account against the real built images — the Owner signing in with a
// password and no second step (#694), and one person in two clinics choosing one at sign-in and switching to the other from the user menu. Runs after
// the platform specs: the second clinic is the one the console spec creates.
import { test, expect } from './helpers/fixtures';
import { signOut } from './helpers/sign-in';
import { psql } from './helpers/cli';

const RECEPTIONIST = { email: 'reception@e2e.clinic.test', password: 'Frontdesk-E2e-1Aa!' };
const SECOND_CLINIC = { slug: 'e2e-second-clinic', name: 'E2E Second Clinic' };

test.describe.serial('accounts', () => {
  /**
   * #694 inverted: this case used to type a wrong code, then a recovery code, and prove that each recovery code works once. The owner removed the second
   * factor from every profile, so there is no code step to reach and nothing to type into it. What the case proves now is the shipped behaviour - the
   * password opens the session and no code is asked for. The endpoint's refusal and its one-use rules - a spent challenge, a replayed code, a reused
   * recovery code - are covered in `server/tests/mfa/sign-in.test.ts`, which mints a challenge directly.
   */
  test('the second factor is gone: the password alone signs the Owner in, and no code is asked for', async ({ page, bootstrapInfo }) => {
    await page.goto('/login');
    await page.locator('input[name="identifier"]').fill(bootstrapInfo.ownerEmail);
    await page.locator('input[name="password"]').fill(bootstrapInfo.ownerPassword);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL((url) => !url.pathname.startsWith('/login'));
    await expect(page.getByLabel('Authenticator code')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Verify and sign in' })).toHaveCount(0);
    await signOut(page);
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
    await page.locator('input[name="identifier"]').fill(RECEPTIONIST.email);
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
