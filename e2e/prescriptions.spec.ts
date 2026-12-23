// 053 (MVP v1.51 §28 RX1–RX10, RX15; audit F1 e2e coverage): a doctor's prescription end to end against the real built images, in
// English — the licence number the prescriber needs (RX3), a patient with a penicillin allergy checked in at the front desk, the
// Doctor opening the visit and its *Prescription* section, a catalogue drug (the dental starter list, `dental:<slug>`) with its
// regimen, the high allergy warning (RX9) answered by *Issue anyway* with a reason (RX10), the issued prescription (number and
// verification code, RX7), its print (the PDF is built and the `prescription` report event recorded, RX15) and its cancellation
// with a reason (RX8).
// Runs after the critical path, whose Doctor (Dana Khan), working hours and billing set-up it uses — and, like reception.spec.ts,
// needs the clinic's plan to hold `core.prescriptions` (every plan does since migration 20261029150000).
import fs from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { test, expect, closeDialog, closePreview } from './helpers/fixtures';
import { signIn, switchUser } from './helpers/sign-in';
import { t } from './helpers/i18n';

const DOCTOR = { name: 'Dana Khan', email: 'doctor@e2e.clinic.test', password: 'Doctor-E2e-1Aa!' };
const LICENSE = 'DHA-E2E-48213';
const PATIENT = { first: 'Nadia', last: 'Prescott', phone: '0504445566' };
const PATIENT_NAME = `${PATIENT.first} ${PATIENT.last}`;
const ALLERGY = 'Penicillin';

const NUMBER_RE = /^RX-\d{4}-\d{5}$/;
const CODE_RE = /^[0-9A-HJKMNP-TV-Z]{8}$/; // Crockford base32 without I, L, O, U (prescription.constants CODE_ALPHABET)

/** The patient registration form with a penicillin allergy; the submit is *Register and check in* (037 walk-in). */
async function registerAndCheckIn(page: Page) {
  await page.goto('/patients/new');
  await page.locator('input[name="first_name"]').fill(PATIENT.first);
  await page.locator('input[name="last_name"]').fill(PATIENT.last);
  await page.locator('input[name="phone"]').fill(PATIENT.phone);
  await page.locator('input[name="date_of_birth"]').fill('1985-03-12');
  await page.getByRole('radio', { name: 'Male', exact: true }).click();
  // The allergy list is a chip input: type, pick the suggestion "Penicillin / البنسلين".
  await page.locator('input[name="allergies"]').fill(ALLERGY);
  await page.getByRole('option', { name: /^Penicillin/ }).first().click();
  await expect(page.getByRole('list', { name: t('en', 'add_patient.allergies') }).getByText(/^Penicillin/)).toBeVisible();
  await page.getByRole('button', { name: t('en', 'add_patient.register_and_check_in'), exact: true }).click();
  await page.waitForURL(/\/patients\/[0-9a-f-]{36}/);
}

/** The walk-in dialog's doctor: pick ours by the option's own text. */
async function chooseDoctor(dialog: Locator) {
  const select = dialog.locator('select[name="walk_in_provider"]');
  await expect(select.locator('option', { hasText: DOCTOR.name })).toHaveCount(1);
  const label = (await select.locator('option', { hasText: DOCTOR.name }).textContent())?.trim() ?? DOCTOR.name;
  await select.selectOption({ label });
}

/**
 * The check-in either opens the payment (a fee is due: take it as filled in) or finishes at once (the fee is 0 — the critical
 * path chose 0, reception.spec.ts may have set 100 by the time this runs) — the spec does not depend on which.
 */
async function settleCheckIn(page: Page) {
  const dialogs = page.getByRole('dialog');
  const amount = dialogs.locator('input[name="amount"]');
  await expect(async () => {
    if (await amount.isVisible()) return;
    expect(await dialogs.count()).toBe(0);
  }).toPass({ timeout: 30_000 });
  if (await amount.isVisible()) {
    await dialogs.getByRole('button', { name: /^(Issue and save payment|Save payment)$/ }).click();
    await expect(page.getByTestId('payment-saved')).toBeVisible();
    await closeDialog(page);
  }
}

/** Opens the appointment dialog for the named patient via the appointments list view (as critical-path.spec.ts does). */
async function openAppointmentDialog(page: Page, fullName: string) {
  await page.goto('/appointments?view=list');
  const row = page.getByText(fullName).first();
  await expect(row).toBeVisible({ timeout: 15_000 });
  await row.click();
  await expect(page.getByRole('dialog')).toBeVisible();
}

const pathOf = (url: string) => new URL(url).pathname;
const isPost = (path: RegExp) => (r: import('@playwright/test').Response) => path.test(pathOf(r.url())) && r.request().method() === 'POST';

test('the doctor prescribes: licence, allergy warning acknowledged, issued with a code, printed, then cancelled', async ({ page, bootstrapInfo }) => {
  test.setTimeout(420_000);
  let encounterId = '';
  let number = '';
  let code = '';
  let prescriptionId = '';

  await test.step('sign in as the Owner', async () => {
    await signIn(page, bootstrapInfo.ownerEmail, bootstrapInfo.ownerPassword, 'en');
  });

  await test.step('RX3: the Doctor gets a licence number in the staff details (issuing needs it)', async () => {
    await page.goto('/admin/users');
    await page.getByRole('button', { name: `${t('en', 'users.edit_details')}: ${DOCTOR.name}` }).click();
    const dialog = page.getByRole('dialog', { name: t('en', 'users.details_title', { name: DOCTOR.name }) });
    await expect(dialog).toBeVisible();
    await dialog.locator('input[name="license_number"]').fill(LICENSE);
    // A retry of this test finds the number already there: no PUT is sent then, only the dialog closes — so the PUT is observed, not awaited.
    let putStatus = 0;
    const onResponse = (r: import('@playwright/test').Response) => {
      if (/\/api\/v1\/users\/[0-9a-f-]{36}$/.test(pathOf(r.url())) && r.request().method() === 'PUT') putStatus = r.status();
    };
    page.on('response', onResponse);
    await page.locator('button[type="submit"][form="user-details-form"]').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    page.off('response', onResponse);
    expect([0, 200]).toContain(putStatus);
  });

  await test.step('the front desk: a patient allergic to penicillin is registered and checked in with the Doctor', async () => {
    await registerAndCheckIn(page);
    const dialog = page.getByRole('dialog', { name: t('en', 'patient_profile.walk_in_checkin.title') });
    await expect(dialog).toBeVisible();
    await chooseDoctor(dialog);
    await dialog.getByRole('button', { name: 'Check in', exact: true }).click();
    await settleCheckIn(page);
  });

  await test.step('switch to the Doctor and open the visit', async () => {
    await switchUser(page, DOCTOR.email, DOCTOR.password, 'en');
    await openAppointmentDialog(page, PATIENT_NAME);
    await page.getByRole('button', { name: 'Open visit' }).click();
    await page.waitForURL(/\/encounters\//);
    encounterId = page.url().split('/encounters/')[1]?.split(/[/?]/)[0] ?? '';
    expect(encounterId).not.toBe('');
  });

  await test.step('RX1: the Prescription section opens; the Doctor holds a licence so nothing says issuing is blocked', async () => {
    await page.goto(`/encounters/${encounterId}?panel=prescription`);
    await expect(page.locator('#step-prescription')).toHaveAttribute('data-panel-open', 'true');
    const editor = page.getByTestId('prescription-editor');
    await expect(editor).toBeVisible({ timeout: 20_000 });
    await expect(editor).toContainText(t('en', 'prescriptions.panel.new_prescription'));
    await expect(editor).toContainText(ALLERGY); // "Allergies: Penicillin / البنسلين"
    await expect(page.getByText(t('en', 'prescriptions.panel.license_hint'))).toHaveCount(0);
    await expect(page.getByText(t('en', 'prescriptions.panel.not_provider'))).toHaveCount(0);
  });

  await test.step('RX6, RX13: add Amoxicillin 500 mg from the catalogue — the draft is created with its defaults', async () => {
    await page.locator('input[name="prescription-drug"]').fill('Amoxicillin');
    const option = page.getByRole('option', { name: /^Amoxicillin 500 mg/ }).first();
    await expect(option).toBeVisible({ timeout: 15_000 });
    const created = page.waitForResponse(isPost(/\/api\/v1\/encounters\/[0-9a-f-]{36}\/prescriptions$/));
    await option.click();
    expect((await created).status()).toBe(201);
    const item = page.getByTestId('prescription-item');
    await expect(item).toHaveCount(1);
    await expect(item).toContainText('Amoxicillin 500 mg');
    await expect(item.locator('select[name$="-dose_unit"]')).toHaveValue('capsule');
    await expect(item.locator('select[name$="-frequency"]')).toHaveValue('tid');
    await expect(item.locator('input[name$="-duration_days"]')).toHaveValue('5');
  });

  await test.step('RX6: change the regimen to twice a day for 7 days', async () => {
    const item = page.getByTestId('prescription-item');
    await item.locator('select[name$="-frequency"]').selectOption('bid');
    await item.locator('input[name$="-duration_days"]').fill('7');
    await expect(item.locator('input[name$="-duration_days"]')).toHaveValue('7');
  });

  await test.step('RX9-RX10: the penicillin allergy is a high warning — the button becomes Issue anyway, with a reason box', async () => {
    const warnings = page.getByTestId('safety-warnings');
    await expect(warnings).toBeVisible();
    const high = warnings.locator('li[data-severity="high"]');
    await expect(high).toHaveCount(1);
    await expect(high).toContainText(t('en', 'prescriptions.severities.high'));
    await expect(high).toContainText(new RegExp(`covers ${t('en', 'prescriptions.classes.penicillin')}`));
    await expect(page.getByTestId('issue-prescription')).toHaveText(t('en', 'prescriptions.panel.issue_anyway'));
    await page.locator('input[name="prescription-ack-reason"]').fill('Tolerated amoxicillin before, e2e acknowledgement');
  });

  await test.step('RX7, RX10: Issue anyway saves the changes, acknowledges the warning and issues — number and code come back, the PDF is built', async () => {
    const issued = page.waitForResponse(isPost(/\/api\/v1\/prescriptions\/[0-9a-f-]{36}\/issue$/));
    // Issue and print builds the PDF (a lazy chunk) and records the `prescription` report event once it is ready for the print dialog.
    const printed = page.waitForResponse(isPost(/\/api\/v1\/report-events$/), { timeout: 60_000 });
    await page.getByTestId('issue-prescription').click();

    const response = await issued;
    expect(response.status()).toBe(200);
    const rx = ((await response.json()) as { data: Record<string, any> }).data;
    prescriptionId = rx.id;
    number = rx.number;
    code = rx.verification_code;
    expect(number).toMatch(NUMBER_RE);
    expect(code).toMatch(CODE_RE);
    expect(rx.status).toBe('issued');
    expect(rx.items).toHaveLength(1);
    expect(rx.items[0]).toMatchObject({ generic_name: 'Amoxicillin', strength: '500 mg', frequency: 'bid', duration_days: 7 });
    // What the print is built from: the allergy copy, the prescriber's licence, the acknowledged high warning with its reason.
    expect(rx.allergies_snapshot.join(' ')).toContain(ALLERGY);
    expect(rx.prescriber_snapshot.license_number).toBe(LICENSE);
    expect(rx.safety_acknowledgements.acknowledged).toEqual(['allergy_class:1:penicillin']);
    expect(rx.safety_acknowledgements.reason).toBe('Tolerated amoxicillin before, e2e acknowledgement');

    const report = await printed;
    expect(report.status()).toBeLessThan(300);
    expect(report.request().postDataJSON()).toMatchObject({ kind: 'prescription', subject_id: prescriptionId, format: 'pdf' });
    // Issue and print shows the document first (#448); the card below is behind that dialog until it is closed.
    await closePreview(page);
  });

  await test.step('the issued card shows the number, status, drug and regimen', async () => {
    const card = page.getByTestId('issued-prescription');
    await expect(card).toHaveCount(1);
    await expect(card).toHaveAttribute('data-status', 'issued');
    await expect(card.getByRole('heading', { name: number })).toBeVisible();
    await expect(card).toContainText(t('en', 'prescriptions.statuses.issued'));
    await expect(card).toContainText('Amoxicillin 500 mg');
    await expect(card).toContainText(t('en', 'prescriptions.frequencies.bid'));
    await expect(card).toContainText(t('en', 'prescriptions.item.days_other', { count: 7 }));
    // The card offers print, correct and cancel while the visit is open.
    await expect(card.getByRole('button', { name: t('en', 'prescriptions.panel.print'), exact: true })).toBeVisible();
    await expect(card.getByRole('button', { name: t('en', 'prescriptions.panel.correct'), exact: true })).toBeVisible();
    await expect(card.getByRole('button', { name: t('en', 'prescriptions.panel.cancel'), exact: true })).toBeVisible();
  });

  await test.step('RX15: reprint records the report event; Save PDF downloads a real PDF named after the number', async () => {
    const card = page.getByTestId('issued-prescription');
    const reprinted = page.waitForResponse(isPost(/\/api\/v1\/report-events$/), { timeout: 60_000 });
    await card.getByRole('button', { name: t('en', 'prescriptions.panel.print'), exact: true }).click();
    const again = await reprinted;
    expect(again.status()).toBeLessThan(300);
    expect(again.request().postDataJSON()).toMatchObject({ kind: 'prescription', subject_id: prescriptionId });
    await closePreview(page);

    await card.getByRole('button', { name: t('en', 'prescriptions.panel.more'), exact: true }).click();
    // The hidden print iframe may also trigger a download in headless Chromium — only the named one is ours.
    const download = page.waitForEvent('download', { predicate: (d) => d.suggestedFilename().startsWith('prescription-'), timeout: 60_000 });
    await page.getByRole('button', { name: t('en', 'reports.menu.save_pdf'), exact: true }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe(`prescription-${number}.pdf`);
    const bytes = fs.readFileSync((await file.path()) as string);
    expect(bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(bytes.length).toBeGreaterThan(2_000);
  });

  await test.step('the visit reads back the same after a reload: the patient on the letterhead, the issued prescription in the list', async () => {
    const listed = page.waitForResponse((r) => pathOf(r.url()) === `/api/v1/encounters/${encounterId}/prescriptions` && r.request().method() === 'GET');
    await page.reload();
    const visit = ((await (await listed).json()) as { data: { prescriptions: Array<Record<string, any>>; letterhead: Record<string, any>; issuer: Record<string, boolean> } }).data;
    expect(visit.letterhead.patient).toMatchObject({ first_name: PATIENT.first, last_name: PATIENT.last });
    expect(visit.letterhead.patient.allergies.join(' ')).toContain(ALLERGY);
    expect(visit.issuer).toEqual({ is_provider: true, has_license: true });
    expect(visit.prescriptions.filter((p) => p.status === 'issued').map((p) => p.number)).toEqual([number]);
    expect(visit.prescriptions[0].verification_code).toBe(code);
    await expect(page.locator('#step-prescription')).toHaveAttribute('data-panel-open', 'true');
    await expect(page.getByTestId('issued-prescription').getByRole('heading', { name: number })).toBeVisible({ timeout: 20_000 });
  });

  await test.step('RX8: cancel the prescription with a reason — the card says cancelled and offers nothing more', async () => {
    const card = page.getByTestId('issued-prescription');
    await card.getByRole('button', { name: t('en', 'prescriptions.panel.cancel'), exact: true }).click();
    const dialog = page.getByRole('dialog', { name: t('en', 'prescriptions.cancel.title', { number }) });
    await expect(dialog).toBeVisible();
    // A reason under 3 characters is refused on the field before anything is sent.
    await dialog.locator('textarea').first().fill('x');
    await dialog.getByRole('button', { name: t('en', 'prescriptions.cancel.confirm'), exact: true }).click();
    await expect(dialog.getByText(t('en', 'prescriptions.cancel.reason_length', { min: 3, max: 300 }))).toBeVisible();

    const reason = 'Wrong drug chosen, patient allergic';
    await dialog.locator('textarea').first().fill(reason);
    const cancelled = page.waitForResponse(isPost(/\/api\/v1\/prescriptions\/[0-9a-f-]{36}\/cancel$/));
    await dialog.getByRole('button', { name: t('en', 'prescriptions.cancel.confirm'), exact: true }).click();
    expect((await cancelled).status()).toBe(200);
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await expect(page.getByText(t('en', 'prescriptions.panel.cancelled_toast', { number })).first()).toBeVisible();
    await expect(card).toHaveAttribute('data-status', 'cancelled');
    await expect(card).toContainText(t('en', 'prescriptions.statuses.cancelled'));
    await expect(card).toContainText(t('en', 'prescriptions.panel.cancelled_because', { reason }));
    await expect(card.getByRole('button', { name: t('en', 'prescriptions.panel.print'), exact: true })).toHaveCount(0);
    await expect(card.getByRole('button', { name: t('en', 'prescriptions.panel.correct'), exact: true })).toHaveCount(0);
    await expect(card.getByRole('button', { name: t('en', 'prescriptions.panel.cancel'), exact: true })).toHaveCount(0);
  });

  await test.step('the cancellation is kept after a reload, and the number is not reused', async () => {
    await page.reload();
    const card = page.getByTestId('issued-prescription');
    await expect(card.getByRole('heading', { name: number })).toBeVisible({ timeout: 20_000 });
    await expect(card).toHaveAttribute('data-status', 'cancelled');
    await expect(card).toContainText('Wrong drug chosen, patient allergic');
  });
});
