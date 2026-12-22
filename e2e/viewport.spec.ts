// 079 (#389): a real viewport, on the built client, deciding the layout a person actually sees.
//
// `useMediaQuery` answers from `window.matchMedia`, and `client/src/test/test-runtime.ts` removes `matchMedia` - so every jsdom test takes the
// fallback and the wide/compact branch is decided nowhere. The branch is not cosmetic: the patient hub's header renders its quick actions as a row
// on a wide screen and folds them into one *More* menu under `md` (`PatientHubHeader.tsx:424`: `wide ? <ActionList/> : moreMenu`). A regression
// there is a header with actions that cannot be reached on a tablet, and no unit test can see it.
//
// **The evidence is a named action, not the container.** The `role="group"` the actions live in renders whether or not it holds anything - the
// first version of this file asserted the group and passed while the action it named did not exist. The action is *Book appointment*, from the
// hub's own list (`PatientHub.tsx:272`): it needs an active patient and Appointments Create, which the Doctor has (`config/permissions.ts`), and
// nothing else - so the setup is one registration and one sign-in, and the assertions are the first thing after them.
//
// The other half of this - the same action absent for an inactive patient - is #398 rather than a third attempt here: setting a patient inactive
// has no route in the app (no `status` field on `PATCH /patients/:id`, no control on the edit page), and the version that wrote it in SQL kept the
// spec failing before its assertions ever ran.
import { test, expect } from './helpers/fixtures';
import { signIn, switchUser } from './helpers/sign-in';
import { registerPatient } from './helpers/walk-in';
import { t } from './helpers/i18n';

const WIDE = { width: 1280, height: 900 };
const NARROW = { width: 390, height: 844 };

const DOCTOR = { email: 'doctor@e2e.clinic.test', password: 'Doctor-E2e-1Aa!' };

test('the patient hub folds its quick actions under the wide breakpoint', async ({ page, bootstrapInfo }) => {
  test.setTimeout(180_000);

  const patient = { first: 'Wide', last: 'Viewport', phone: '0505556788' };

  await test.step('the front desk registers a patient, and the Doctor opens the hub', async () => {
    await signIn(page, bootstrapInfo.ownerEmail, bootstrapInfo.ownerPassword, 'en');
    await registerPatient(page, patient, 'Register Patient');
    const hub = new URL(page.url()).pathname;
    expect(hub, 'the registration did not land on the patient').toMatch(/^\/patients\/[0-9a-f-]{36}$/);
    await switchUser(page, DOCTOR.email, DOCTOR.password, 'en');
    await page.goto(hub);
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
});
