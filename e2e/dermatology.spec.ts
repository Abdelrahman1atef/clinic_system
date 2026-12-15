// 038 (MVP v1.34 §27 DM1-DM11, audit finding F1 tests): the dermatology module end to end against the real built images, in
// English — the operator gives the clinic the Dermatology specialty from the console, the clinic's Owner then gets the
// hub's *Skin* tab, places a lesion on the body map, records an observation with warning signs (DM5), a biopsy (DM7) and a
// photograph behind a recorded consent (DM6), and the hub header chip and the follow-up list show it.
// The specialty is taken away again afterwards (SQL, like entitlements.spec.ts) so no later spec depends on it.
// Needs the e2e stack (docker compose, see global-setup.ts); not run by unit-test jobs. Run it after the platform specs
// (the plan must be the bootstrapped one again, which entitlements.spec.ts restores in its afterAll) — see playwright.config.ts.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from './helpers/fixtures';
import { signIn } from './helpers/sign-in';
import { bumpEntitlementVersion, flushCaches, psql } from './helpers/cli';
import { CONSOLE_URL, consoleSignIn } from './helpers/console';
import { t } from './helpers/i18n';

const here = path.dirname(fileURLToPath(import.meta.url));
const PHOTO_FIXTURE = path.join(here, 'fixtures', 'xray-sample.png');

const patient = { first: 'Noor', last: 'Skin', phone: '0505556677' };
const patientName = `${patient.first} ${patient.last}`;

const DERM_ASSIGNED = `select count(*) from organization_specialties os join specialties s on s.id = os.specialty_id where s.slug = 'dermatology'`;

test.afterAll(() => {
  // Safety net: the clinic must not keep the specialty whatever happened above (the dental starter content stays untouched).
  if (psql(DERM_ASSIGNED).trim() !== '0') {
    psql(`delete from organization_specialties where specialty_id = (select id from specialties where slug = 'dermatology')`);
    // A specialty feeds entitlements, so this teardown has the same gap entitlements.spec.ts had: a flush alone leaves a resolution
    // written back by a request in flight stamped with the version the next read expects. Bump after flushing.
    flushCaches();
    bumpEntitlementVersion();
  }
});

test('dermatology: specialty from the console, body map lesion, warning signs, biopsy, photograph, follow-up and header chip', async ({ page, browser, bootstrapInfo }) => {
  test.setTimeout(600_000);
  let patientId = '';
  let tenantId = '';

  const skinTab = page.getByRole('tab', { name: t('en', 'hub.tabs.skin'), exact: true });
  const dialogNamed = (name: string | RegExp) => page.getByRole('dialog', { name });
  const save = (dialog: ReturnType<typeof dialogNamed>) => dialog.getByRole('button', { name: t('en', 'common.save'), exact: true }).click();

  await test.step('sign in as the Owner and register a patient', async () => {
    await signIn(page, bootstrapInfo.ownerEmail, bootstrapInfo.ownerPassword, 'en');
    await page.goto('/patients/new');
    await page.locator('input[name="first_name"]').fill(patient.first);
    await page.locator('input[name="last_name"]').fill(patient.last);
    await page.locator('input[name="phone"]').fill(patient.phone);
    await page.locator('input[name="date_of_birth"]').fill('1985-03-12');
    await page.getByRole('radio', { name: 'Female', exact: true }).click();
    await page.getByRole('button', { name: 'Register Patient', exact: true }).click();
    await page.waitForURL(/\/patients\/[0-9a-f-]{36}/);
    patientId = page.url().split('/patients/')[1]?.split(/[/?]/)[0] ?? '';
    expect(patientId).toMatch(/^[0-9a-f-]{36}$/);
  });

  await test.step('before: a dental clinic has no Skin tab', async () => {
    await expect(page.getByRole('tab', { name: t('en', 'hub.tabs.overview'), exact: true })).toBeVisible();
    await expect(skinTab).toHaveCount(0);
  });

  await test.step('operator console: the Features tab says derm.chart is off, then the Dermatology specialty is given to the clinic', async () => {
    const consolePage = await (await browser.newContext()).newPage();
    await consoleSignIn(consolePage);
    tenantId = psql(`select id from organizations where name = '${bootstrapInfo.orgName.replace(/'/g, "''")}'`).trim();
    expect(tenantId).toMatch(/^[0-9a-f-]{36}$/);

    await consolePage.goto(`${CONSOLE_URL}/tenants/${tenantId}?tab=features`);
    const row = consolePage.getByTestId('feature-derm.chart');
    await expect(row).toBeVisible();
    // derm.chart is a records module: not entitled, it keeps read access, so the console says Read-only (not Off).
    await expect(row.getByText('Read-only', { exact: true })).toBeVisible();

    await consolePage.goto(`${CONSOLE_URL}/tenants/${tenantId}`);
    await consolePage.getByRole('button', { name: 'Edit specialties' }).click();
    const dialog = consolePage.getByRole('dialog', { name: 'Clinic specialties' });
    const dermatology = dialog.getByRole('checkbox', { name: /^Dermatology/ });
    await expect(dermatology).toBeVisible();
    await dermatology.check();
    await dialog.getByRole('button', { name: /^Save/ }).click();
    await expect(consolePage.getByText('Specialties saved')).toBeVisible();
    await expect(consolePage.getByTestId('tenant-specialties')).toContainText('Dermatology');

    // The save clears the clinic's cached modules: the Features tab already shows the module on.
    await consolePage.goto(`${CONSOLE_URL}/tenants/${tenantId}?tab=features`);
    await expect(consolePage.getByTestId('feature-derm.chart').getByText('On', { exact: true })).toBeVisible();
    await consolePage.context().close();
  });

  await test.step('the clinic session now carries derm.chart: the hub shows the Skin tab', async () => {
    // The session is restored from the cookie by one refresh, whose payload carries the clinic's modules.
    await page.reload();
    await expect(skinTab).toBeVisible();
    await skinTab.click();
    await expect(page.getByRole('list', { name: t('en', 'derm.list.label') })).toHaveCount(0);
    await expect(page.getByText(t('en', 'derm.list.empty_title'))).toBeVisible();
    await expect(page.getByText(t('en', 'derm.counts.active', { count: 0 }))).toBeVisible();
  });

  await test.step('pick the trunk on the body map (site chooser) and place a lesion: type and size', async () => {
    await page.locator('select[name="derm-site"]').selectOption('trunk');
    await page.getByRole('radiogroup', { name: t('en', 'derm.fields.side'), exact: true }).getByRole('radio', { name: t('en', 'derm.sides.right'), exact: true }).click();
    await page.getByRole('button', { name: t('en', 'derm.map.place'), exact: true }).click();

    const dialog = dialogNamed(t('en', 'derm.lesion.new_title'));
    await expect(dialog).toBeVisible();
    await dialog.locator('select[name="derm-lesion_type"]').selectOption('naevus');
    await dialog.locator('input[name="derm-size_mm"]').fill('4');
    await save(dialog);
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await expect(page.getByText(t('en', 'derm.lesion.saved_number', { number: 1 }))).toBeVisible();
    await expect(page.locator('[data-lesion="1"]')).toHaveCount(1);
    await expect(page.getByRole('list', { name: t('en', 'derm.list.label') }).getByRole('button', { name: /^#1/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: /^Lesion #1/ })).toBeVisible();
    // Size 4 mm and no observation yet: no warning signs.
    await expect(page.locator('[data-lesion="1"] circle')).not.toHaveClass(/fill-danger/);
    await expect(page.getByText(t('en', 'derm.flags.warning'), { exact: true })).toHaveCount(0);
  });

  await test.step('DM5: an observation with an ABCDE yes and 7 mm marks the lesion with warning signs', async () => {
    await page.getByRole('button', { name: t('en', 'derm.panel.add_observation'), exact: true }).click();
    const dialog = dialogNamed(t('en', 'derm.observation.title', { number: 1 }));
    await expect(dialog).toBeVisible();
    await dialog.locator('input[name="derm-size_mm"]').fill('7');
    await dialog.getByRole('radiogroup', { name: t('en', 'derm.abcde.asymmetry'), exact: true }).getByRole('radio', { name: t('en', 'derm.answers.yes'), exact: true }).click();
    // The dialog warns while the answers are typed.
    await expect(dialog.getByText(t('en', 'derm.observation.warning_hint'))).toBeVisible();
    await save(dialog);
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await expect(page.getByText(t('en', 'derm.observation.saved'))).toBeVisible();
    // The flag shows in the list, the count badge and on the map marker; the observation lists its sign.
    await expect(page.getByRole('list', { name: t('en', 'derm.list.label') }).getByText(t('en', 'derm.flags.warning'), { exact: true })).toBeVisible();
    await expect(page.getByText(t('en', 'derm.counts.flagged', { count: 1 }))).toBeVisible();
    await expect(page.locator('[data-lesion="1"] circle')).toHaveClass(/fill-danger/);
    await expect(page.getByText(t('en', 'derm.abcde.asymmetry'))).toBeVisible();
  });

  await test.step('DM7: record a biopsy; the lesion shows an open biopsy', async () => {
    await page.getByRole('button', { name: t('en', 'derm.panel.record_biopsy'), exact: true }).click();
    const dialog = dialogNamed(t('en', 'derm.biopsy.new_title', { number: 1 }));
    await expect(dialog).toBeVisible();
    await save(dialog); // today, punch, no laboratory — the defaults are a valid biopsy
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByText(t('en', 'derm.biopsy.saved'))).toBeVisible();
    await expect(page.getByRole('list', { name: t('en', 'derm.list.label') }).getByText(t('en', 'derm.flags.biopsy_open'), { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: t('en', 'derm.biopsy.record_result'), exact: true })).toBeVisible();
  });

  await test.step('DM6: record the photo consent, then add a photograph of the lesion', async () => {
    await expect(page.getByText(t('en', 'derm.consent.none'), { exact: true })).toBeVisible();
    await page.getByRole('button', { name: t('en', 'derm.consent.record'), exact: true }).click();
    const consent = dialogNamed(t('en', 'derm.consent.record_title'));
    await expect(consent).toBeVisible();
    await save(consent); // the clinical-record choice is ticked by default
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByText(t('en', 'derm.consent.allows'), { exact: true })).toBeVisible();

    await page.getByRole('button', { name: t('en', 'derm.panel.add_photo'), exact: true }).click();
    const dialog = dialogNamed(t('en', 'derm.photo.title', { number: 1 }));
    await expect(dialog).toBeVisible();
    // A recorded consent: no verbal-consent tick is asked for.
    await expect(dialog.getByText(t('en', 'derm.photo.no_consent'))).toHaveCount(0);
    await dialog.locator('input[name="lesion-photo"]').setInputFiles(PHOTO_FIXTURE);
    await dialog.locator('input[name="derm-caption"]').fill('e2e lesion photo');
    await dialog.getByRole('button', { name: t('en', 'derm.photo.upload'), exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 30_000 });

    await expect(page.getByText(t('en', 'derm.photo.saved'))).toBeVisible();
    await expect(page.getByRole('img', { name: /e2e lesion photo|Lesion photograph/ })).toBeVisible();
    await expect(page.getByRole('list', { name: t('en', 'derm.list.label') }).getByText(t('en', 'derm.flags.photos', { count: 1 }))).toBeVisible();
  });

  await test.step('the hub header chip counts the lesion, its warning signs and the open biopsy, and opens the Skin tab', async () => {
    await page.goto(`/patients/${patientId}`);
    const chip = page.getByRole('button', { name: new RegExp(t('en', 'hub.header.skin', { count: 1 })) }).first();
    await expect(chip).toBeVisible();
    await expect(chip).toContainText(t('en', 'hub.header.skin_flagged', { count: 1 }));
    await expect(chip).toContainText(t('en', 'hub.header.skin_biopsies', { count: 1 }));
    await chip.click();
    await expect(skinTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('list', { name: t('en', 'derm.list.label') })).toBeVisible();
  });

  await test.step('DM7: the follow-up list carries the biopsy until the result is in and the patient is told', async () => {
    await page.goto('/follow-ups');
    const row = page.getByRole('row').filter({ hasText: patientName });
    await expect(row).toHaveCount(1, { timeout: 15_000 });
    await expect(row).toContainText(
      t('en', 'follow_ups.biopsy_note', {
        number: 1,
        method: t('en', 'derm.methods.punch'),
        state: t('en', 'follow_ups.biopsy_states.awaiting_result'),
      }),
    );
    await row.getByRole('link', { name: t('en', 'follow_ups.open_skin') }).click();
    await page.waitForURL(new RegExp(`/patients/${patientId}\\?tab=skin`));
    await expect(page.getByRole('heading', { name: /^Lesion #1/ }).or(page.getByRole('list', { name: t('en', 'derm.list.label') }))).toBeVisible();
  });
});
