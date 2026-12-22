// 079 (#389): a real viewport, on the built client, deciding the layout a person actually sees.
//
// `useMediaQuery` answers from `window.matchMedia`, and `client/src/test/test-runtime.ts` removes `matchMedia` - so every jsdom test
// takes the fallback and the wide/compact branch is decided nowhere. The branch is not cosmetic: the patient hub's header renders its
// quick actions as a row on a wide screen and folds them into one *More* menu under `md` (PatientHubHeader.tsx: `wide ? ActionList :
// moreMenu`). A regression there is a header with actions that cannot be reached on a tablet, and no unit test can see it.
//
// This runs against the e2e stack's built images, so the viewport is a real one and the layout is the one the clinic gets.
import { test, expect } from './helpers/fixtures';
import { signIn } from './helpers/sign-in';
import { t } from './helpers/i18n';

const WIDE = { width: 1280, height: 900 };
const NARROW = { width: 390, height: 844 };

const patient = { first: 'Wide', last: 'Viewport', phone: '0505556788' };

test('the patient hub folds its quick actions under the wide breakpoint, and only there', async ({ page, bootstrapInfo }) => {
  test.setTimeout(180_000);

  await signIn(page, bootstrapInfo.ownerEmail, bootstrapInfo.ownerPassword, 'en');

  await test.step('a patient to open', async () => {
    await page.goto('/patients/new');
    await page.locator('input[name="first_name"]').fill(patient.first);
    await page.locator('input[name="last_name"]').fill(patient.last);
    await page.locator('input[name="phone"]').fill(patient.phone);
    await page.locator('input[name="date_of_birth"]').fill('1991-03-12');
    await page.getByRole('radio', { name: 'Female', exact: true }).click();
    await page.getByRole('button', { name: 'Register Patient', exact: true }).click();
    await page.waitForURL(/\/patients\/[0-9a-f-]{36}/);
  });

  const actions = page.getByRole('group', { name: t('en', 'hub.actions.label') });
  const more = page.getByRole('button', { name: t('en', 'hub.actions.more') });
  const openVisit = page.getByRole('button', { name: t('en', 'hub.actions.open_visit') });

  await test.step('wide: the actions are the row itself, and there is no More menu', async () => {
    await page.setViewportSize(WIDE);
    await expect(actions).toBeVisible();
    // The actions are reachable without opening anything: this is the wide branch, not a fallback that happens to look right.
    await expect(openVisit).toBeVisible();
    await expect(more).toHaveCount(0);
  });

  await test.step('narrow: the row is gone and the same action is behind More', async () => {
    await page.setViewportSize(NARROW);
    await expect(more).toBeVisible();
    // Not "hidden by CSS" - the row is not rendered at all, which is what makes the menu the only way in.
    await expect(openVisit).toHaveCount(0);
    await more.click();
    const menu = page.getByRole('dialog', { name: t('en', 'hub.actions.label') });
    await expect(menu.getByRole('button', { name: t('en', 'hub.actions.open_visit') })).toBeVisible();
  });

  await test.step('and back to wide: the row returns without a reload', async () => {
    await page.keyboard.press('Escape');
    await page.setViewportSize(WIDE);
    await expect(openVisit).toBeVisible();
    await expect(more).toHaveCount(0);
  });
});
