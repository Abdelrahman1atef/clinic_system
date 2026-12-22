// 079 (#389): a real viewport, on the built client, deciding the layout a person actually sees.
//
// `useMediaQuery` answers from `window.matchMedia`, and `client/src/test/test-runtime.ts` removes `matchMedia` - so every jsdom test takes the
// fallback and the wide/compact branch is decided nowhere. The branch is not cosmetic: the patient hub's header renders its quick actions as a row
// on a wide screen and folds them into one *More* menu under `md` (PatientHubHeader.tsx: `wide ? ActionList : moreMenu`). A regression there is a
// header with actions that cannot be reached on a tablet, and no unit test can see it.
//
// **The evidence is the action, not the container.** The `role="group"` the actions live in renders whether or not it holds anything, so asserting
// that the group is visible proves the container and nothing else - which is how the first version of this file passed while the action it named
// did not exist at all. Every entry in that list is conditional (`useTodayActions.tsx:140`): *Open visit* needs a provider, Encounters Create, and
// an appointment that is checked in, in progress or completed. So this spec carries both halves of that: a patient checked in at the desk, whose
// *Open visit* must be there, and a patient registered with no appointment at all, whose *Open visit* must not be - with the same container visible
// in both. If the action stops depending on the appointment the second half fails; if it stops rendering the first one does.
//
// The check-in is driven by `helpers/walk-in.ts`, the front-desk spec's own two steps moved there rather than copied: `Register and check in` opens
// the *Walk-in check-in* dialog (doctor, fee, *Check in*) and only then the payment dialog, and a second hand-written version of that sequence is a
// second thing to get wrong - which is what the first version of this file did.
import { test, expect } from './helpers/fixtures';
import { signIn, switchUser } from './helpers/sign-in';
import { chooseDoctor, payTheFee } from './helpers/walk-in';
import { t } from './helpers/i18n';
import type { Page } from '@playwright/test';

const WIDE = { width: 1280, height: 900 };
const NARROW = { width: 390, height: 844 };

const DOCTOR = { email: 'doctor@e2e.clinic.test', password: 'Doctor-E2e-1Aa!' };

/** Registers a patient, and for `checkIn` runs the desk's check-in the way the front-desk spec does. Returns the hub's address. */
async function register(page: Page, patient: { first: string; last: string; phone: string }, checkIn: boolean): Promise<string> {
  await page.goto('/patients/new');
  await page.locator('input[name="first_name"]').fill(patient.first);
  await page.locator('input[name="last_name"]').fill(patient.last);
  await page.locator('input[name="phone"]').fill(patient.phone);
  await page.locator('input[name="date_of_birth"]').fill('1991-03-12');
  await page.getByRole('radio', { name: 'Female', exact: true }).click();
  await page.getByRole('button', { name: checkIn ? 'Register and check in' : 'Register Patient', exact: true }).click();
  await page.waitForURL(/\/patients\/[0-9a-f-]{36}/);
  const hub = new URL(page.url()).pathname;
  if (checkIn) {
    // Two dialogs, in this order: the walk-in check-in (the doctor, the fee, *Check in*), then the payment the clinic's billing settings make
    // part of it. `chooseDoctor` and `payTheFee` are the front-desk spec's own.
    const dialog = page.getByRole('dialog', { name: 'Walk-in check-in' });
    await expect(dialog).toBeVisible();
    await chooseDoctor(dialog);
    await expect(dialog.getByTestId('walk-in-fee')).toContainText('100');
    await dialog.getByRole('button', { name: 'Check in', exact: true }).click();
    await payTheFee(page);
  }
  return hub;
}

test('the patient hub folds its quick actions under the wide breakpoint, and only where they exist', async ({ page, bootstrapInfo }) => {
  test.setTimeout(240_000);

  const checkedIn = { first: 'Wide', last: 'Viewport', phone: '0505556788' };
  const noAppointment = { first: 'Narrow', last: 'Viewport', phone: '0505556799' };
  let checkedInHub = '';
  let noAppointmentHub = '';

  await test.step('the desk registers one patient and checks them in, and one who is only registered', async () => {
    await signIn(page, bootstrapInfo.ownerEmail, bootstrapInfo.ownerPassword, 'en');
    checkedInHub = await register(page, checkedIn, true);
    noAppointmentHub = await register(page, noAppointment, false);
  });

  await test.step('the Doctor opens the patient who is here today', async () => {
    await switchUser(page, DOCTOR.email, DOCTOR.password, 'en');
    await page.goto(checkedInHub);
  });

  const actions = page.getByRole('group', { name: t('en', 'hub.actions.label') });
  const more = page.getByRole('button', { name: t('en', 'hub.actions.more') });
  // The label the component renders for this action (`useTodayActions.tsx:402`: `t('appointments.actions.open_visit')`).
  const openVisit = page.getByRole('button', { name: t('en', 'appointments.actions.open_visit') });

  await test.step('wide: the action is a button of its own, and there is no More menu', async () => {
    await page.setViewportSize(WIDE);
    await expect(actions).toBeVisible();
    // The action, not the container.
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
    await expect(menu.getByRole('button', { name: t('en', 'appointments.actions.open_visit') })).toBeVisible();
    await page.keyboard.press('Escape');
  });

  await test.step('back to wide: the row returns without a reload', async () => {
    await page.setViewportSize(WIDE);
    await expect(openVisit).toBeVisible();
    await expect(more).toHaveCount(0);
  });

  await test.step("and the action belongs to the appointment: a patient with none does not have it, with the same container", async () => {
    await page.goto(noAppointmentHub);
    await page.setViewportSize(WIDE);
    // The container renders either way - which is exactly why it cannot be the evidence.
    await expect(actions).toBeVisible();
    await expect(openVisit).toHaveCount(0);
  });
});
