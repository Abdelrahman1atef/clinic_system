// 026 (US6, R24, FR-036): the Arabic pass — sign-in, patient registration, booking, the visit, the invoice and
// the dashboard render right-to-left with no visible untranslated text and no i18next `missingKey` console
// output (the fixtures.ts console guard already fails the test on the latter and on any CSP violation).
// Runs after critical-path.spec.ts (playwright.config.ts project `dependencies`) and reuses its Doctor, room and
// working hours — only the patient is new, so booking has somewhere to land without re-doing all of US6's setup.
import { test, expect, closeDialog } from './helpers/fixtures';
import { signIn, switchUser } from './helpers/sign-in';

// A missing key renders as the raw dotted path (i18next's default when a key has no translation) — e.g.
// `encounter.actions.complete` leaking to the screen instead of its Arabic text. Anchored to this app's actual
// top-level translation namespaces (not a generic "word.word" pattern) so a real dotted string shown on screen
// for other reasons — an e-mail, a version number — is never a false positive.
const NAMESPACES = [
  'common', 'errors', 'dashboard', 'organization', 'login', 'patients', 'patient_profile', 'appointments', 'users',
  'roles', 'settings', 'add_patient', 'nav', 'messages', 'actions', 'audit', 'fields', 'auth', 'branch_settings',
  'rooms', 'hours', 'holidays', 'waitlist', 'schedule', 'encounters', 'encounter', 'dental', 'timeline',
  'treatment_plans', 'treatment_plan', 'documents', 'edit_patient', 'patient_import', 'header_search', 'catalog',
  'perio', 'hub', 'today', 'visit', 'reports', 'topbar', 'alerts', 'previsit', 'coverage', 'visitCategory',
  'intake', 'follow_ups', 'billing', 'invoice', 'payment', 'creditNote', 'services', 'communication', 'consent',
];
const UNTRANSLATED_KEY_RE = new RegExp(`\\b(?:${NAMESPACES.join('|')})\\.[a-z][a-z0-9_.]*\\b`);

async function assertRtlAndTranslated(page: import('@playwright/test').Page) {
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const bodyText = await page.locator('body').innerText();
  expect(bodyText).not.toMatch(UNTRANSLATED_KEY_RE);
}

test('the §22 critical path screens render right-to-left in Arabic with no untranslated text', async ({ page, bootstrapInfo }) => {
  // #39: this spec walked the whole §22 path on Playwright's 60-second global default (`playwright.config.ts:20`), the only
  // journey spec with no budget of its own - so on a loaded runner it timed out and read as a product failure (two runs of
  // the same commit `33c7f635`: one where it never appeared, one where it failed with `Test timeout of 60000ms exceeded`).
  // 420s is the budget `critical-path.spec.ts` carries for the same journey in English; this spec walks that path in Arabic
  // and asserts RTL and translation on every screen along it, so it cannot need less. A number chosen here, not inherited.
  test.setTimeout(420_000);
  const doctor = { email: 'doctor@e2e.clinic.test', password: 'Doctor-E2e-1Aa!' };
  const patientName = { first: 'سارة', last: 'العمري' };
  let patientId = '';
  let encounterId = '';

  await test.step('sign in (Arabic)', async () => {
    await signIn(page, bootstrapInfo.ownerEmail, bootstrapInfo.ownerPassword, 'ar');
    await assertRtlAndTranslated(page);
  });

  await test.step('register a patient (Arabic)', async () => {
    await page.goto('/patients/new');
    await assertRtlAndTranslated(page);
    await page.locator('input[name="first_name"]').fill(patientName.first);
    await page.locator('input[name="last_name"]').fill(patientName.last);
    await page.locator('input[name="phone"]').fill('0509876543');
    await page.locator('input[name="date_of_birth"]').fill('1992-03-20');
    await page.getByRole('radio', { name: 'أنثى', exact: true }).click();
    await page.getByRole('button', { name: 'تسجيل وحجز موعد' }).click();
    await page.waitForURL(/\/appointments/);
    await assertRtlAndTranslated(page);
  });

  await test.step('book an appointment with the Doctor (Arabic)', async () => {
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.locator('select[name="provider_id"]').selectOption({ label: 'Dana Khan' });
    await page.waitForTimeout(500);
    // Today's slots may already be used up by critical-path.spec.ts's own two bookings (same doctor, same
    // organisation) — "Next available" finds the next free one on any day instead of assuming today has room.
    await dialog.getByRole('button', { name: 'أقرب موعد متاح' }).click();
    const slot = dialog.locator('[role="radio"]').first();
    await expect(slot).toBeVisible({ timeout: 15_000 });
    await slot.click();
    await dialog.getByRole('button', { name: 'حجز موعد' }).click();
    await expect(dialog).toBeHidden();
  });

  await test.step('find the patient and check them in (Arabic)', async () => {
    await page.goto('/patients');
    await page.locator('input[type="search"]').first().fill(patientName.first);
    await page.waitForTimeout(500);
    const row = page.getByText(patientName.first).first();
    await expect(row).toBeVisible({ timeout: 10_000 });
    await row.click();
    await page.waitForURL(/\/patients\/[0-9a-f-]+/);
    patientId = page.url().split('/patients/')[1]?.split(/[/?]/)[0] ?? '';
    await assertRtlAndTranslated(page);

    const openRow = async () => {
      await page.goto('/appointments?view=list');
      const row = page.getByText(patientName.first).first();
      await expect(row).toBeVisible({ timeout: 15_000 });
      await row.click();
      await expect(page.getByRole('dialog')).toBeVisible();
      return row;
    };
    // The appointment dialog does not close itself after a status transition — re-navigating (not just
    // re-clicking the same, still-open dialog) is what actually gets a fresh one.
    await openRow();
    await page.getByRole('button', { name: 'تأكيد', exact: true }).click();
    await openRow();
    await page.getByRole('button', { name: 'تسجيل الحضور', exact: true }).click();
    // 046 (MVP v1.44 §8 rule 28): a visit booked for a LATER day asks the desk to confirm the early arrival (the appointment moves to today). "Next available"
    // books today itself while today still has free slots (e.g. a run after midnight), and then there is nothing to confirm - so the confirmation is clicked
    // only when it appears (the English journey books two days ahead, always).
    const early = page.getByRole('dialog', { name: 'يرجى التأكيد' });
    const checkedIn = page.getByRole('dialog').getByText('تم الحضور').first();
    await Promise.race([early.waitFor({ state: 'visible', timeout: 20_000 }).catch(() => undefined), checkedIn.waitFor({ state: 'visible', timeout: 20_000 }).catch(() => undefined)]);
    if (await early.isVisible()) await early.getByRole('button', { name: 'تسجيل الحضور اليوم', exact: true }).click();
    // 044: the answer refreshes the open dialog — wait for it, or closing first lets the refresh open it again.
    await expect(page.getByRole('dialog').getByText('تم الحضور').first()).toBeVisible();
    // The dialog does not close itself after the transition — close it before anything else touches the page
    // (switchUser's own click would otherwise be blocked by it).
    await closeDialog(page);
  });

  await test.step('the visit (Arabic)', async () => {
    await switchUser(page, doctor.email, doctor.password, 'ar');
    await page.goto('/appointments?view=list');
    const apptRow = page.getByText(patientName.first).first();
    await expect(apptRow).toBeVisible({ timeout: 15_000 });
    await apptRow.click();
    // 051 (MVP v1.49 §8 rule 27): one «فتح الزيارة» starts the visit of a checked-in patient.
    await page.getByRole('button', { name: 'فتح الزيارة' }).click();
    await page.waitForURL(/\/encounters\//);
    encounterId = page.url().split('/encounters/')[1]?.split(/[/?]/)[0] ?? '';
    await assertRtlAndTranslated(page);

    await page.locator('textarea[name="chief_complaint"]').fill('حساسية في الضرس السفلي الأيمن.');
    const saved = page.waitForResponse((r) => new URL(r.url()).pathname === `/api/v1/encounters/${encounterId}` && r.request().method() === 'PUT');
    await page.getByRole('button', { name: 'حفظ الملاحظات' }).click();
    expect((await saved).status()).toBe(200);
    // 044: the visit shows one section at a time (`?panel=`) — open the Summary, as from the section bar.
    await page.goto(`/encounters/${encounterId}?panel=summary`);
    await expect(page.locator('#step-summary')).toHaveAttribute('data-panel-open', 'true');
    // 051: «إغلاق الزيارة» (was «إكمال الزيارة»). Two exist (page header + Summary card, both encounter.actions.complete) —
    // scope to the Summary region, then confirm the "Close this visit?" dialog that follows.
    await page.getByRole('region', { name: 'الملخص' }).getByRole('button', { name: 'إغلاق الزيارة' }).click();
    const confirmDialog = page.getByRole('dialog', { name: 'تأكيد' });
    await expect(confirmDialog).toBeVisible();
    await confirmDialog.getByRole('button', { name: 'تأكيد', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByText('مكتملة').first()).toBeVisible();
  });

  await test.step('the invoice (Arabic)', async () => {
    await switchUser(page, bootstrapInfo.ownerEmail, bootstrapInfo.ownerPassword, 'ar');
    await page.goto(`/encounters/${encounterId}`);
    await page.getByRole('button', { name: 'إنشاء فاتورة', exact: true }).click();
    await page.waitForURL(/\/billing\/invoices\//);
    await assertRtlAndTranslated(page);
    await page.getByRole('button', { name: 'إصدار', exact: true }).click();
  });

  await test.step('the dashboard (Arabic)', async () => {
    await page.goto('/dashboard');
    await expect(page.getByTestId('clinic-dashboard')).toBeVisible();
    await assertRtlAndTranslated(page);
  });

  void patientId;
});
