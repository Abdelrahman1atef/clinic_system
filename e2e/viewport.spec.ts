// 079 (#389): a real viewport, on the built client, deciding the layout a person actually sees.
//
// `useMediaQuery` answers from `window.matchMedia`, and `client/src/test/test-runtime.ts` removes `matchMedia` - so every jsdom test takes the
// fallback and the wide/compact branch is decided nowhere. The branch is not cosmetic: the patient hub's header renders its quick actions as a row
// on a wide screen and folds them into one *More* menu under `md` (`PatientHubHeader.tsx:424`: `wide ? <ActionList/> : moreMenu`). A regression
// there is a header with actions that cannot be reached on a tablet, and no unit test can see it.
//
// **The evidence is a named action, not the container.** The `role="group"` the actions live in renders whether or not it holds anything - the
// first version of this file asserted the group and passed while the action it named did not exist. The action here is *Book appointment*, from the
// hub's own list (`PatientHub.tsx:272`), which an active patient with Appointments Create has, and which no viewport change should move out of the
// row or out of the menu.
//
// The negative half is the same action on an **inactive** patient: every entry in that list tests `active` except upload and edit, so the
// container is never empty for a Doctor - asserting an empty container would be asserting the container again. What must be true is that the named
// action is gone, at both widths, while the page still renders.
import { test, expect } from './helpers/fixtures';
import { signIn, switchUser } from './helpers/sign-in';
import { registerPatient } from './helpers/walk-in';
import { psql } from './helpers/cli';
import { t } from './helpers/i18n';

const WIDE = { width: 1280, height: 900 };
const NARROW = { width: 390, height: 844 };

const DOCTOR = { email: 'doctor@e2e.clinic.test', password: 'Doctor-E2e-1Aa!' };

test('the patient hub folds its quick actions under the wide breakpoint, and only where they exist', async ({ page, bootstrapInfo }) => {
  test.setTimeout(240_000);

  const active = { first: 'Wide', last: 'Viewport', phone: '0505556788' };
  const inactive = { first: 'Narrow', last: 'Viewport', phone: '0505556799' };
  let activeHub = '';
  let inactiveHub = '';

  await test.step('the front desk registers two patients, and one of them leaves', async () => {
    await signIn(page, bootstrapInfo.ownerEmail, bootstrapInfo.ownerPassword, 'en');
    await registerPatient(page, active, 'Register Patient');
    activeHub = new URL(page.url()).pathname;
    await registerPatient(page, inactive, 'Register Patient');
    inactiveHub = new URL(page.url()).pathname;
    // `PatientStatus` has no route of its own in the client (`inactive` is set by the API), so the state is written the way
    // `entitlements.spec.ts` writes plan state: in the database, then read back through the page under test.
    const id = inactiveHub.split('/').pop() ?? '';
    expect(id, 'the registered patient has no id in its address').toMatch(/^[0-9a-f-]{36}$/);
    expect(psql(`update patients set status = 'inactive' where id = '${id}' returning status`).trim(), 'the patient could not be made inactive').toBe('inactive');
  });

  await test.step('the Doctor opens the active patient', async () => {
    await switchUser(page, DOCTOR.email, DOCTOR.password, 'en');
    await page.goto(activeHub);
  });

  const actions = page.getByRole('group', { name: t('en', 'hub.actions.label') });
  const more = page.getByRole('button', { name: t('en', 'hub.actions.more') });
  // The hub's own action (`PatientHub.tsx:272`), and the label it renders.
  const book = page.getByRole('button', { name: t('en', 'patient_profile.book_appointment') });

  await test.step('wide: the action is a button of the row, and there is no More menu', async () => {
    await page.setViewportSize(WIDE);
    await expect(actions).toBeVisible();
    // The action, not the container.
    await expect(book).toBeVisible();
    await expect(more).toHaveCount(0);
  });

  await test.step('narrow: the action is gone from the page and behind More', async () => {
    await page.setViewportSize(NARROW);
    await expect(more).toBeVisible();
    // Not "hidden by CSS" - the row is not rendered at all, which is what makes the menu the only way in.
    await expect(book).toHaveCount(0);
    await more.click();
    const menu = page.getByRole('dialog', { name: t('en', 'hub.actions.label') });
    await expect(menu.getByRole('button', { name: t('en', 'patient_profile.book_appointment') })).toBeVisible();
    await page.keyboard.press('Escape');
  });

  await test.step('back to wide: the row returns without a reload', async () => {
    await page.setViewportSize(WIDE);
    await expect(book).toBeVisible();
    await expect(more).toHaveCount(0);
  });

  await test.step('and the action is the patient\'s state: the inactive patient does not have it, at either width', async () => {
    await page.goto(inactiveHub);
    await page.setViewportSize(WIDE);
    // The page renders, and the container with it - which is exactly why neither can be the evidence.
    await expect(actions).toBeVisible();
    await expect(book).toHaveCount(0);
    await page.setViewportSize(NARROW);
    await expect(book).toHaveCount(0);
  });
});
