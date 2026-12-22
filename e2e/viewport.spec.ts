// 079 (#389): a real viewport, on the built client, deciding the layout a person actually sees.
//
// `useMediaQuery` answers from `window.matchMedia`, and `client/src/test/test-runtime.ts` removes `matchMedia` - so every jsdom test takes the
// fallback and the wide/compact branch is decided nowhere.
//
// #407 changed what this file has to prove. The pinned header is now one line plus the tab row at every width, and the patient's primary action
// (`variant: 'primary'`, Book appointment) is a button on that line at every width; the rest of the quick actions are behind *More* at every
// width. So the assertion is no longer "a row on a wide screen, a menu under `md`" - it is the same promise at both widths: the primary action is
// reachable on the line itself, and a secondary action is reachable through the menu, and neither depends on the viewport.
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

    const more = page.getByRole('button', { name: t('en', 'hub.actions.more') });
  // The hub's own action (`PatientHub.tsx:272`), and the label it renders. #407: it carries `variant: 'primary'`, so it is the
  // one action the pinned line keeps as a button - the rest of the quick actions are behind *More* at every width.
  const pinned = page.getByTestId('hub-header');

  await test.step('wide: the primary action is a button of the pinned line, the rest behind More', async () => {
    await page.setViewportSize(WIDE);
    await expect(pinned).toBeVisible();
    // The action inside the pinned row, not merely "a row rendered somewhere".
    await expect(pinned.getByRole('button', { name: t('en', 'patient_profile.book_appointment') })).toBeVisible();
    await expect(more).toBeVisible();
    // A secondary action is not on the line - it is reachable, but only through the menu.
    await expect(pinned.getByRole('button', { name: t('en', 'patient_profile.edit_patient') })).toHaveCount(0);
    await more.click();
    const menu = page.getByRole('dialog', { name: t('en', 'hub.actions.label') });
    await expect(menu.getByRole('button', { name: t('en', 'patient_profile.edit_patient') })).toBeVisible();
    await page.keyboard.press('Escape');
  });

  await test.step('narrow: the same line, the same primary action, the same menu', async () => {
    await page.setViewportSize(NARROW);
    await expect(pinned).toBeVisible();
    await expect(pinned.getByRole('button', { name: t('en', 'patient_profile.book_appointment') })).toBeVisible();
    await expect(more).toBeVisible();
    await more.click();
    const menu = page.getByRole('dialog', { name: t('en', 'hub.actions.label') });
    await expect(menu.getByRole('button', { name: t('en', 'patient_profile.edit_patient') })).toBeVisible();
    await page.keyboard.press('Escape');
  });

  await test.step('back to wide: the same, without a reload', async () => {
    await page.setViewportSize(WIDE);
    await expect(pinned.getByRole('button', { name: t('en', 'patient_profile.book_appointment') })).toBeVisible();
    await expect(more).toBeVisible();
  });
});
