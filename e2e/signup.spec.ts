// Audit follow-up F2 (MVP v1.26 §26 G14–G26, §6 rule 25; specs/031-public-site-onboarding): a clinic signs itself up, end
// to end against the real built images, in English — the public site's pricing page offers the trial (its link leads to the
// app host this stack serves), the app's /signup form is filled in (its proof-of-work puzzle is solved by the page itself), the
// verification e-mail arrives at the stack's mail sink (Mailpit, compose.e2e.yaml — the real SMTP path of shared/mailer.ts), its
// link opens, the trial clinic and its Owner exist, the Owner sets the second factor up, sees the *Finish setting up your clinic*
// checklist, a used link says it was already used, and the first clinic cannot see what the new one holds.
//
// Creates a second organisation (the Owner's own clinic stays untouched). Runs last: the `signup` project of playwright.config.ts.
import { test, expect } from './helpers/fixtures';
import { freshCode, signIn, signOut } from './helpers/sign-in';
import { psql } from './helpers/cli';
import { serverT, t } from './helpers/i18n';
import { baseUrl, siteUrl } from './env';
import type { APIRequestContext, Page } from '@playwright/test';

const SITE_URL = (process.env.E2E_SITE_URL ?? siteUrl).replace(/\/$/, '');
/** The mail sink's HTTP API (compose.e2e.yaml publishes it on the loopback). */
const MAIL_URL = (process.env.E2E_MAIL_URL ?? 'http://127.0.0.1:8025').replace(/\/$/, '');
const PASSWORD = 'Signup-E2e-9Zq!x';

interface SinkMessage {
  ID: string;
  Subject: string;
}

/** The newest e-mail the sink holds for an address, once it has arrived (the API sends it in the background of the sign-up request). */
async function mailTo(request: APIRequestContext, address: string): Promise<{ subject: string; text: string }> {
  let found: SinkMessage | undefined;
  await expect
    .poll(
      async () => {
        const res = await request.get(`${MAIL_URL}/api/v1/search?query=${encodeURIComponent(`to:${address}`)}`);
        if (!res.ok()) return 0;
        const body = (await res.json()) as { messages?: SinkMessage[] };
        found = body.messages?.[0];
        return body.messages?.length ?? 0;
      },
      { timeout: 45_000, message: `an e-mail for ${address} in the mail sink at ${MAIL_URL}` }
    )
    .toBeGreaterThan(0);
  const message = await (await request.get(`${MAIL_URL}/api/v1/message/${(found as SinkMessage).ID}`)).json();
  return { subject: String((message as { Subject?: string }).Subject ?? ''), text: String((message as { Text?: string }).Text ?? '') };
}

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
  let signupQuery = '';
  let verifyPath = '';

  await test.step('the public site offers the free trial, and its link leads to the app host sign-up form', async () => {
    // A context of its own: the public site is another origin with its own CSP and nothing to do with the clinic session.
    const context = await browser.newContext();
    const site = await context.newPage();
    await site.goto(`${SITE_URL}/en/pricing/`);
    await expect(site).toHaveTitle(/Pricing/);
    const start = site.locator('a[href*="/signup?"]').first();
    await expect(start).toBeVisible();
    // The link is the one the stack serves (compose.e2e.yaml sets PUBLIC_APP_URL): clicking it reaches the app's own form.
    await start.click();
    // #40: the app host carries the run's port, so match the origin rather than a fixed `http://localhost`.
    await site.waitForURL((url) => url.pathname === '/signup' && url.origin === new URL(baseUrl).origin);
    await expect(site.locator('input[name="clinic_name"]')).toBeVisible();
    signupQuery = new URL(site.url()).search;
    expect(signupQuery).toMatch(/lang=en/);
    await context.close();
  });

  await test.step('the form on the app host: fill it in and submit — the page asks for the e-mailed link', async () => {
    await page.goto(`/signup${signupQuery}`);
    await expect(page.getByRole('heading', { name: t('en', 'signup.title') })).toBeVisible();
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

  await test.step('the verification e-mail reaches the mail sink, and the clinic does not exist yet', async () => {
    const mail = await mailTo(page.request, owner.email);
    expect(mail.subject).toBe(serverT('en', 'mail.signup_subject'));
    // The link on the app host the mail is built for (CLIENT_URL), carrying the token the API stored the hash of.
    const link = /(https?:\/\/[^\s"<>]+\/signup\/verify\?token=[A-Za-z0-9_-]{20,200})/.exec(mail.text);
    expect(link, `a verification link in the e-mail text: ${mail.text.slice(0, 200)}`).not.toBeNull();
    const url = new URL((link as RegExpExecArray)[1]);
    expect(url.origin).toBe(new URL(baseUrl).origin);
    verifyPath = `${url.pathname}${url.search}`;
    expect(psql(`select count(*) from pending_signups where email_normalized = '${owner.email}'`).trim()).toBe('1');
    expect(psql(`select count(*) from users where email = '${owner.email}'`).trim()).toBe('0');
  });

  await test.step('open the link: the trial clinic is created and the new Owner sets the second factor up', async () => {
    await page.goto(verifyPath);
    await setUpSecondFactor(page, owner.email);
    await page.waitForURL(/\/dashboard/);
    expect(psql(`select o.status from organizations o join users u on u.organization_id = o.id where u.email = '${owner.email}'`).trim()).toBe('trialing');
    expect(psql(`select o.name from organizations o join users u on u.organization_id = o.id where u.email = '${owner.email}'`).trim()).toBe(clinicName);
    // The pending row is gone once the link is used.
    expect(psql(`select count(*) from pending_signups where email_normalized = '${owner.email}'`).trim()).toBe('0');
  });

  await test.step('the dashboard points at Finish setup, and the setup page shows the checklist with billing still to review', async () => {
    // The checklist is not on the dashboard any more: `OnboardingChecklist` is rendered by `ClinicSetupView` with
    // `alwaysVisible` (`client/src/pages/ClinicSetupView.tsx:4`), and the dashboard carries a banner whose *Finish setup*
    // link goes to `/clinic-setup` (`setup.banner_other` / `setup.finish`). This step asserted the card on the dashboard,
    // which is where it used to be - the run's own page snapshot shows the banner and a "Finish setup" link, and no
    // checklist, which is the component working as it is now written.
    const finish = page.getByRole('link', { name: t('en', 'setup.finish') });
    await expect(finish).toBeVisible();
    await finish.click();
    await page.waitForURL(/\/clinic-setup/);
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

  await test.step('sign out; the same link used again says it was already used and offers sign-in', async () => {
    await signOut(page);
    await page.goto(verifyPath);
    await expect(page.getByRole('heading', { name: t('en', 'signup.used_title') })).toBeVisible();
    await expect(page.getByText(t('en', 'signup.used_body'))).toBeVisible();
    // Never "your clinic is ready" to someone who is not signed in.
    await expect(page.getByText('Your clinic is ready')).toHaveCount(0);
    await expect(page.getByRole('link', { name: t('en', 'login.sign_in') })).toHaveAttribute('href', '/login');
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
