// Audit follow-up F1 (MVP v1.26 §26 G14–G26, §6 rule 25; specs/031-public-site-onboarding): a clinic signs itself up, end
// to end against the real built images, in English — the public site's pricing page offers the trial, the app's /signup form
// is filled in (its proof-of-work puzzle is solved by the page itself), the e-mailed link opens, the trial clinic and its Owner
// exist, the Owner sets the second factor up, sees the *Finish setting up your clinic* checklist, and the first clinic cannot
// see what the new one holds.
//
// The e-mailed link: the API never writes an e-mail's text to its log (029 FR-015 — `mail.not_configured` carries the template
// kind and the length only) and the database holds only the SHA-256 of the token, so the real link cannot be read back. The
// spec therefore replaces the pending sign-up's token hash with the hash of a token it chose — exactly what a mailed link
// would carry — and opens `/signup/verify?token=…` as the mail would. The verify route itself runs unchanged.
//
// Creates a second organisation (the Owner's own clinic stays untouched). Runs last: see the `signup` project note in the report.
import crypto from 'node:crypto';
import { test, expect } from './helpers/fixtures';
import { freshCode, signIn, signOut } from './helpers/sign-in';
import { psql } from './helpers/cli';
import { t } from './helpers/i18n';
import type { Page } from '@playwright/test';

const SITE_URL = (process.env.E2E_SITE_URL ?? 'http://site.localhost').replace(/\/$/, '');
const PASSWORD = 'Signup-E2e-9Zq!x';

/** The second factor every new Owner sets up before the session opens — the same steps as the sign-in helper's set-up branch. */
async function setUpSecondFactor(page: Page, email: string) {
  await page.waitForURL(/\/factor-setup/);
  const secret = (await page.locator('span[dir="ltr"]').first().innerText()).trim();
  await page.locator('input[name="code"]').fill(await freshCode(page, email, secret));
  await page.getByRole('button', { name: t('en', 'mfa.confirm') }).click();
  const codes = page.getByRole('list', { name: t('en', 'mfa.recovery_title') }).getByRole('listitem');
  await expect(codes.first()).toBeVisible();
  await page.getByLabel(t('en', 'mfa.recovery_saved')).check();
  await page.getByRole('button', { name: t('en', 'mfa.continue') }).click();
}

test('self-service sign-up: public site, form, e-mailed link, trial clinic, set-up checklist, isolated from the first clinic', async ({ page, browser, bootstrapInfo }) => {
  test.setTimeout(480_000);
  const run = Date.now().toString(36);
  const owner = { first: 'Salma', last: 'Nasser', email: `owner-${run}@signup-e2e.test` };
  const clinicName = `Signup E2E Clinic ${run}`;
  const patient = { first: 'Zainab', last: `Newclinic${run}`, phone: '0507778899' };
  // The token the "e-mail" carries: URL-safe, 20–200 characters (the verify route's own check).
  const token = `e2e-${crypto.randomBytes(24).toString('base64url')}`;
  let signupHref = '';

  await test.step('the public site offers the free trial on its pricing page', async () => {
    // A context of its own: the public site is another origin with its own CSP and nothing to do with the clinic session.
    const context = await browser.newContext();
    const site = await context.newPage();
    await site.goto(`${SITE_URL}/en/pricing/`);
    await expect(site).toHaveTitle(/Pricing/);
    const start = site.locator('a[href*="/signup?"]').first();
    await expect(start).toBeVisible();
    signupHref = (await start.getAttribute('href')) ?? '';
    expect(signupHref).toMatch(/\/signup\?(.*&)?lang=en/);
    await context.close();
  });

  await test.step('the trial link lands on the app host sign-up form', async () => {
    // The built site's trial link points at the address baked into the image (https://localhost — not served by the e2e stack),
    // so the visit goes to the app host directly with the same query the site hands over.
    const query = new URL(signupHref, 'http://localhost').search;
    await page.goto(`/signup${query || '?lang=en'}`);
    await expect(page.locator('input[name="clinic_name"]')).toBeVisible();
    await expect(page.getByRole('heading', { name: t('en', 'signup.title') })).toBeVisible();
  });

  await test.step('fill the form and submit — the page asks for the e-mailed link', async () => {
    await page.locator('input[name="clinic_name"]').fill(clinicName);
    await page.locator('input[name="first_name"]').fill(owner.first);
    await page.locator('input[name="last_name"]').fill(owner.last);
    await page.locator('input[name="email"]').fill(owner.email);
    await page.locator('input[name="phone"]').fill('0551234567');
    await page.locator('input[name="password"]').fill(PASSWORD);
    await page.locator('select[name="country"]').selectOption('SA');
    await page.locator('input[name="city"]').fill('Riyadh');
    await page.locator('select[name="specialty"]').selectOption('dentistry');
    await page.getByRole('radio', { name: t('en', 'common.yes'), exact: true }).click(); // "Do you also treat patients?"
    await page.locator('input[name="accept_terms"]').check();
    const submitted = page.waitForResponse((r) => r.url().endsWith('/api/public/signup') && r.request().method() === 'POST');
    await page.getByRole('button', { name: t('en', 'signup.submit') }).click();
    expect((await submitted).status()).toBe(200);
    await expect(page.getByText(t('en', 'signup.check_body', { email: owner.email }))).toBeVisible();
  });

  await test.step('a pending sign-up exists and the clinic does not yet', async () => {
    expect(psql(`select count(*) from pending_signups where email_normalized = '${owner.email}'`).trim()).toBe('1');
    expect(psql(`select count(*) from users where email = '${owner.email}'`).trim()).toBe('0');
    // Stand in for the mail: the link's token, stored the way the API stores it (SHA-256, hex).
    const swapped = psql(
      `with u as (update pending_signups set token_hash = encode(sha256('${token}'::bytea), 'hex') ` +
        `where email_normalized = '${owner.email}' returning 1) select count(*) from u`,
    );
    expect(swapped.trim()).toBe('1');
  });

  await test.step('open the link: the trial clinic is created and the new Owner sets the second factor up', async () => {
    await page.goto(`/signup/verify?token=${token}`);
    await setUpSecondFactor(page, owner.email);
    await page.waitForURL(/\/dashboard/);
    expect(psql(`select o.status from organizations o join users u on u.organization_id = o.id where u.email = '${owner.email}'`).trim()).toBe('trialing');
    expect(psql(`select o.name from organizations o join users u on u.organization_id = o.id where u.email = '${owner.email}'`).trim()).toBe(clinicName);
    // The pending row is gone once the link is used.
    expect(psql(`select count(*) from pending_signups where email_normalized = '${owner.email}'`).trim()).toBe('0');
  });

  await test.step('the dashboard shows the Finish setup checklist, with billing still to review', async () => {
    const checklist = page.getByTestId('onboarding-checklist');
    await expect(checklist).toBeVisible();
    await expect(checklist.getByText(t('en', 'onboarding.title'))).toBeVisible();
    await expect(checklist.getByText(t('en', 'onboarding.items.billing'))).toBeVisible();
    await expect(page.getByTestId('setup-step-billing')).toContainText(t('en', 'onboarding.open'));
  });

  await test.step('the new clinic holds a patient of its own', async () => {
    await page.goto('/patients/new');
    await page.locator('input[name="first_name"]').fill(patient.first);
    await page.locator('input[name="last_name"]').fill(patient.last);
    await page.locator('input[name="phone"]').fill(patient.phone);
    await page.locator('input[name="date_of_birth"]').fill('1990-03-02');
    await page.getByRole('radio', { name: 'Female', exact: true }).click();
    await page.getByRole('button', { name: 'Register Patient', exact: true }).click();
    await page.waitForURL(/\/patients\/[0-9a-f-]{36}/);
    expect(psql(`select count(*) from patients where last_name = '${patient.last}'`).trim()).toBe('1');
  });

  await test.step('sign out; the same link used again says the clinic already exists', async () => {
    await signOut(page);
    await page.goto(`/signup/verify?token=${token}`);
    await expect(page.getByText(t('en', 'signup.ready_body'))).toBeVisible();
  });

  await test.step('the first clinic, another organisation, does not see the new clinic\'s patient', async () => {
    expect(psql(`select count(distinct organization_id) from users where email in ('${bootstrapInfo.ownerEmail}', '${owner.email}')`).trim()).toBe('2');
    await signIn(page, bootstrapInfo.ownerEmail, bootstrapInfo.ownerPassword, 'en');
    await page.goto('/patients');
    const search = page.locator('input[name="q"]');
    await expect(search).toBeVisible();
    const searched = page.waitForResponse(
      (r) => r.url().endsWith('/api/v1/patients/search') && r.request().method() === 'POST' && (r.request().postData() ?? '').includes(patient.last),
    );
    await search.fill(patient.last);
    await search.press('Enter');
    expect((await searched).status()).toBe(200);
    await expect(page.getByText(patient.last)).toHaveCount(0);
    await expect(page.getByText(patient.first)).toHaveCount(0);
  });
});
