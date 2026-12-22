// 079 (#389): a real viewport, on the built client, deciding the layout a person actually sees.
//
// `useMediaQuery` answers from `window.matchMedia`, and `client/src/test/test-runtime.ts` removes `matchMedia` - so every jsdom test takes the
// fallback and the wide/compact branch is decided nowhere. The branch is not cosmetic: the patient hub's header renders its quick actions as a row
// on a wide screen and folds them into one *More* menu under `md` (PatientHubHeader.tsx: `wide ? ActionList : moreMenu`). A regression there is a
// header with actions that cannot be reached on a tablet, and no unit test can see it.
//
// **The evidence is the action, not the container.** The `role="group"` the actions live in renders whether or not it holds anything, so asserting
// that the group is visible proves the container and nothing else - which is how the first version of this file passed while the action it named
// did not exist. So this spec carries both halves: a patient with a today's appointment whose *Open visit* is there, and a patient without one
// whose *Open visit* is not, with the same container visible in both. If the action ever stops depending on the appointment, the second half fails;
// if it stops rendering at all, the first half does.
//
// *Open visit* is a provider's action (`useTodayActions.tsx:140`: `isProvider && can('encounters','create') && status === 'checked_in'`), so the
// assertions run signed in as the Doctor. The patients are registered and checked in as the Owner, through the two buttons the front-desk spec
// already drives.
import { test, expect, closeDialog } from './helpers/fixtures';
import { signIn, switchUser } from './helpers/sign-in';
import { t } from './helpers/i18n';
import type { Page } from '@playwright/test';

const WIDE = { width: 1280, height: 900 };
const NARROW = { width: 390, height: 844 };

const DOCTOR = { email: 'doctor@e2e.clinic.test', password: 'Doctor-E2e-1Aa!' };

/** Registers a patient the way the front desk does, and returns the hub's address. `checkIn` books today's appointment with it. */
async function register(page: Page, patient: { first: string; last: string; phone: string }, checkIn: boolean): Promise<string> {
  await page.goto('/patients/new');
  await page.locator('input[name="first_name"]').fill(patient.first);
  await page.locator('input[name="last_name"]').fill(patient.last);
  await page.locator('input[name="phone"]').fill(patient.phone);
  await page.locator('input[name="date_of_birth"]').fill('1991-03-12');
  await page.getByRole('radio', { name: 'Female', exact: true }).click();
  await page.getByRole('button', { name: checkIn ? 'Register and check in' : 'Register Patient', exact: true }).click();
  if (checkIn) {
    // The fee dialog a check-in opens: the amount is filled in, and saving it puts the patient in the waiting room - checked in, which is the
    // status *Open visit* needs.
    const dialog = page.getByRole('dialog');
    await expect(dialog.locator('input[name="amount"]')).toHaveValue(/^1\d\d(\.\d\d)?$/);
    await dialog.getByRole('button', { name: /^(Issue and save payment|Save payment)$/ }).click();
    await expect(page.getByTestId('payment-saved')).toBeVisible();
    await closeDialog(page);
  }
  await page.waitForURL(/\/patients\/[0-9a-f-]{36}/);
  return new URL(page.url()).pathname;
}

test('the patient hub folds its quick actions under the wide breakpoint, and only where they exist', async ({ page, bootstrapInfo }) => {
  test.setTimeout(240_000);

  const checkedIn = { first: 'Wide', last: 'Viewport', phone: '0505556788' };
  const bookedOnly = { first: 'Narrow', last: 'Viewport', phone: '0505556799' };
  let checkedInHub = '';
  let bookedOnlyHub = '';

  await test.step('the front desk registers one patient and checks them in, and one who is only registered', async () => {
    await signIn(page, bootstrapInfo.ownerEmail, bootstrapInfo.ownerPassword, 'en');
    checkedInHub = await register(page, checkedIn, true);
    bookedOnlyHub = await register(page, bookedOnly, false);
  });

  await test.step('the Doctor opens the patient who is here today', async () => {
    await switchUser(page, DOCTOR.email, DOCTOR.password, 'en');
    await page.goto(checkedInHub);
  });

  const actions = page.getByRole('group', { name: t('en', 'hub.actions.label') });
  const more = page.getByRole('button', { name: t('en', 'hub.actions.more') });
  const openVisit = page.getByRole('button', { name: t('en', 'hub.actions.open_visit') });

  await test.step('wide: the action is a button of its own, and there is no More menu', async () => {
    await page.setViewportSize(WIDE);
    await expect(actions).toBeVisible();
    // The action, not the container: this is the assertion the first version of this file was missing.
    await expect(openVisit).toBeVisible();
    await expect(more).toHaveCount(0);
  });

  await test.step('narrow: the action is gone from the page and behind More', async () => {
    await page.setViewportSize(NARROW);
    await expect(more).toBeVisible();
    // Not "hidden by CSS" - the row is not rendered at all, which is what makes the menu the only way in.
    await expect(openVisit).toHaveCount(0);
    await more.click();
    const menu = page.getByRole('dialog', { name: t('en', 'hub.actions.label') });
    await expect(menu.getByRole('button', { name: t('en', 'hub.actions.open_visit') })).toBeVisible();
    await page.keyboard.press('Escape');
  });

  await test.step('back to wide: the row returns without a reload', async () => {
    await page.setViewportSize(WIDE);
    await expect(openVisit).toBeVisible();
    await expect(more).toHaveCount(0);
  });

  await test.step("and the action belongs to the appointment: a patient with none does not have it, with the same container", async () => {
    await page.goto(bookedOnlyHub);
    await page.setViewportSize(WIDE);
    // The container renders either way - which is exactly why it cannot be the evidence.
    await expect(actions).toBeVisible();
    await expect(openVisit).toHaveCount(0);
    // Under `md` too: whatever this patient's actions are, *Open visit* is not among them. The menu itself is asserted only if there is something
    // to put in it - a patient with no appointment may have no actions at all, and asserting a More button for an empty list would be asserting
    // the container again.
    await page.setViewportSize(NARROW);
    if ((await more.count()) > 0) {
      await more.click();
      const menu = page.getByRole('dialog', { name: t('en', 'hub.actions.label') });
      await expect(menu.getByRole('button', { name: t('en', 'hub.actions.open_visit') })).toHaveCount(0);
    }
  });
});
