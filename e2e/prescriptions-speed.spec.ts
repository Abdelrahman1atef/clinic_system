// 053 phase 1b (MVP v1.51 §28 RX14-RX21; audit F1 e2e coverage, todo-later T021 / T039): prescribing speed against the real built images -
//   * a set printed in THREE clicks (SC-001): the *Prescription* panel, the set's chip, *Issue and print* - the draft comes from the set (`set_id`), nothing is typed;
//   * the print in the Arabic interface: the PDF is built and downloaded (a real PDF named after the number) and the `prescription` report event is recorded;
//   * the Receptionist prints and sends the issued prescription from the Today board (RX16, RX17): `prescriptions:print` + `messages:send`, the `log` channel of the e2e
//     stack "delivers" it (no recipient ever leaves the machine).
// Runs after the critical path (its Doctor Dana Khan, hours and billing set-up, and its Receptionist Reem Nasser). The English journey is prescriptions.spec.ts.
// Written without a run (todo-later T021 / T039): the first run on the built stack is the check; a selector that does not match is the thing to fix, not the intent.
import fs from 'node:fs';
import type { Locator, Page, Response } from '@playwright/test';
import { test, expect, closeDialog, closePreview } from './helpers/fixtures';
import { signIn, switchUser, switchLanguage } from './helpers/sign-in';
import { t } from './helpers/i18n';

const DOCTOR = { name: 'Dana Khan', email: 'doctor@e2e.clinic.test', password: 'Doctor-E2e-1Aa!' };
const RECEPTIONIST = { email: 'reception@e2e.clinic.test', password: 'Frontdesk-E2e-1Aa!' };
const LICENSE = 'DHA-E2E-48213';
/** The base name and phone. Each attempt derives its own from these (see the test body), so a retry starts from a patient it owns. */
const PATIENT = { first: 'Karim', last: 'Speedwell', phone: '0507778899' };
const SET_NAME = 'After extraction'; // the clinic-wide starter set `dental:after-extraction` (ibuprofen, paracetamol, chlorhexidine)

const NUMBER_RE = /^RX-\d{4}-\d{5}$/;
const pathOf = (url: string) => new URL(url).pathname;
const isPost = (path: RegExp) => (r: Response) => path.test(pathOf(r.url())) && r.request().method() === 'POST';

/** The Doctor's licence (issuing needs it, RX3) - idempotent, as in prescriptions.spec.ts: a retry finds it already there. */
async function giveDoctorLicense(page: Page) {
  await page.goto('/admin/users');
  await page.getByRole('button', { name: `${t('en', 'users.edit_details')}: ${DOCTOR.name}` }).click();
  const dialog = page.getByRole('dialog', { name: t('en', 'users.details_title', { name: DOCTOR.name }) });
  await expect(dialog).toBeVisible();
  await dialog.locator('input[name="license_number"]').fill(LICENSE);
  await page.locator('button[type="submit"][form="user-details-form"]').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

/** An adult man with no listed allergy and nothing else to warn about: the set's draft has no high warning, so *Issue and print* needs no acknowledgement. */
async function registerAndCheckIn(page: Page, patient: { first: string; last: string; phone: string }) {
  await page.goto('/patients/new');
  await page.locator('input[name="first_name"]').fill(patient.first);
  await page.locator('input[name="last_name"]').fill(patient.last);
  await page.locator('input[name="phone"]').fill(patient.phone);
  await page.locator('input[name="date_of_birth"]').fill('1982-06-20');
  await page.getByRole('radio', { name: 'Male', exact: true }).click();
  await page.getByRole('button', { name: t('en', 'add_patient.register_and_check_in'), exact: true }).click();
  await page.waitForURL(/\/patients\/[0-9a-f-]{36}/);
}

async function chooseDoctor(dialog: Locator) {
  const select = dialog.locator('select[name="walk_in_provider"]');
  await expect(select.locator('option', { hasText: DOCTOR.name })).toHaveCount(1);
  const label = (await select.locator('option', { hasText: DOCTOR.name }).textContent())?.trim() ?? DOCTOR.name;
  await select.selectOption({ label });
}

/** The check-in either opens the payment (a fee is due: take it as filled in) or finishes at once (the fee is 0) - the spec does not depend on which. */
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

async function openAppointmentDialog(page: Page, fullName: string) {
  await page.goto('/appointments?view=list');
  const row = page.getByText(fullName).first();
  await expect(row).toBeVisible({ timeout: 15_000 });
  await row.click();
  await expect(page.getByRole('dialog')).toBeVisible();
}

test('a set printed in three clicks, the print in Arabic, and the Receptionist printing and sending from the Today board', async ({ page, bootstrapInfo }) => {
  test.setTimeout(480_000);
  let encounterId = '';
  let prescriptionId = '';
  let number = '';
  // A retry runs this journey against the database the failed attempt left (e2e/README.md). The first attempt issues
  // RX-… for this patient, so a second draft made from the same set is three genuine duplicate-therapy warnings - the
  // patient really is still on ibuprofen, paracetamol and chlorhexidine - and the panel rightly offers *Issue anyway*.
  // Each attempt therefore gets its own patient by name and phone, so the draft's warnings are the ones this attempt's
  // own drugs produced and the plain *Issue and print* below is a statement about a patient who is on nothing yet.
  const attempt = test.info().retry;
  const patient = {
    first: PATIENT.first,
    last: attempt === 0 ? PATIENT.last : `${PATIENT.last} ${attempt + 1}`,
    phone: `050777889${attempt}`,
  };
  const patientName = `${patient.first} ${patient.last}`;

  await test.step('the Owner gives the Doctor a licence, then the front desk registers and checks the patient in with the Doctor', async () => {
    await signIn(page, bootstrapInfo.ownerEmail, bootstrapInfo.ownerPassword, 'en');
    await giveDoctorLicense(page);
    await registerAndCheckIn(page, patient);
    const dialog = page.getByRole('dialog', { name: t('en', 'patient_profile.walk_in_checkin.title') });
    await expect(dialog).toBeVisible();
    await chooseDoctor(dialog);
    await dialog.getByRole('button', { name: 'Check in', exact: true }).click();
    await settleCheckIn(page);
  });

  await test.step('the Doctor opens the visit', async () => {
    await switchUser(page, DOCTOR.email, DOCTOR.password, 'en');
    await openAppointmentDialog(page, patientName);
    await page.getByRole('button', { name: 'Open visit' }).click();
    await page.waitForURL(/\/encounters\//);
    encounterId = page.url().split('/encounters/')[1]?.split(/[/?]/)[0] ?? '';
    expect(encounterId).not.toBe('');
    await expect(page.getByTestId('step-bar')).toBeVisible({ timeout: 20_000 });
  });

  await test.step('SC-001: three clicks - the Prescription panel, the set chip, Issue and print - and a prescription is issued and printed', async () => {
    const created = page.waitForResponse(isPost(/\/api\/v1\/encounters\/[0-9a-f-]{36}\/prescriptions$/));
    const issued = page.waitForResponse(isPost(/\/api\/v1\/prescriptions\/[0-9a-f-]{36}\/issue$/));
    const printed = page.waitForResponse(isPost(/\/api\/v1\/report-events$/), { timeout: 60_000 });

    // click 1: the Prescription panel of the visit
    await page.getByTestId('step-bar').getByRole('button', { name: /^Prescription/ }).click();
    await expect(page.getByTestId('set-chips')).toBeVisible({ timeout: 20_000 });
    // click 2: the set's chip - the draft is made from the set, nothing is typed
    await page.getByTestId('set-chips').getByRole('button', { name: new RegExp(SET_NAME) }).click();
    expect((await created).status()).toBe(201);
    const items = page.getByTestId('prescription-item');
    await expect(items).toHaveCount(3);
    // the warnings of this adult with no listed allergy are cautions at most: the button is the plain one, no reason box
    await expect(page.getByTestId('issue-prescription')).toHaveText(t('en', 'prescriptions.panel.issue_and_print'));
    // click 3: Issue and print
    await page.getByTestId('issue-prescription').click();

    const response = await issued;
    expect(response.status()).toBe(200);
    const rx = ((await response.json()) as { data: Record<string, any> }).data;
    prescriptionId = rx.id;
    number = rx.number;
    expect(number).toMatch(NUMBER_RE);
    expect(rx.status).toBe('issued');
    expect(rx.items).toHaveLength(3);
    expect(rx.items.map((i: { generic_name: string }) => i.generic_name).sort()).toEqual(['Chlorhexidine gluconate 0.12%', 'Ibuprofen', 'Paracetamol']);
    const report = await printed;
    expect(report.status()).toBeLessThan(300);
    expect(report.request().postDataJSON()).toMatchObject({ kind: 'prescription', subject_id: prescriptionId, format: 'pdf' });
    await expect(page.getByTestId('issued-prescription').getByRole('heading', { name: number })).toBeVisible();
    // Issue and print shows the document first (#448); the language switch below is behind that dialog until it is closed.
    await closePreview(page);
  });

  await test.step('the print in Arabic: the Arabic interface prints the issued prescription and saves a real PDF named after the number', async () => {
    await switchLanguage(page, 'ar');
    await page.goto(`/encounters/${encounterId}?panel=prescription`);
    const card = page.getByTestId('issued-prescription');
    await expect(card.getByRole('heading', { name: number })).toBeVisible({ timeout: 20_000 });
    const reprinted = page.waitForResponse(isPost(/\/api\/v1\/report-events$/), { timeout: 60_000 });
    await card.getByRole('button', { name: t('ar', 'prescriptions.panel.print'), exact: true }).click();
    const again = await reprinted;
    expect(again.status()).toBeLessThan(300);
    expect(again.request().postDataJSON()).toMatchObject({ kind: 'prescription', subject_id: prescriptionId });
    await closePreview(page);

    await card.getByRole('button', { name: t('ar', 'prescriptions.panel.more'), exact: true }).click();
    const download = page.waitForEvent('download', { predicate: (d) => d.suggestedFilename().startsWith('prescription-'), timeout: 60_000 });
    await page.getByRole('button', { name: t('ar', 'reports.menu.save_pdf'), exact: true }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe(`prescription-${number}.pdf`);
    const bytes = fs.readFileSync((await file.path()) as string);
    expect(bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(bytes.length).toBeGreaterThan(2_000);
    await switchLanguage(page, 'en');
  });

  await test.step('RX16: the Receptionist sees the prescription ready on the Today board and prints it', async () => {
    await switchUser(page, RECEPTIONIST.email, RECEPTIONIST.password, 'en');
    await page.goto('/dashboard');
    const row = await rowOf(page, patientName);
    await expect(row).toBeVisible({ timeout: 30_000 });
    const reprinted = page.waitForResponse(isPost(/\/api\/v1\/report-events$/), { timeout: 60_000 });
    await boardAction(page, row, t('en', 'today.actions.print_prescription'));
    const report = await reprinted;
    expect(report.status()).toBeLessThan(300);
    expect(report.request().postDataJSON()).toMatchObject({ kind: 'prescription', subject_id: prescriptionId });
    await closePreview(page);
  });

  await test.step('RX17: the Receptionist sends the prescription to the patient from the same card (the log channel delivers it)', async () => {
    const row = await rowOf(page, patientName);
    await boardAction(page, row, t('en', 'today.actions.send_prescription'));
    const dialog = page.getByTestId('prescription-send-dialog');
    await expect(dialog).toBeVisible({ timeout: 20_000 });
    const sent = page.waitForResponse(isPost(new RegExp(`/api/v1/prescriptions/${prescriptionId}/send$`)));
    await page.getByTestId('send-prescription').click();
    expect(((await sent).status())).toBeLessThan(300);
    await expect(page.getByText(t('en', 'prescriptions.send.sent', { number })).first()).toBeVisible();
  });
});

/**
 * The Today board row of this attempt's patient. A row's accessible name is every cell joined, so a plain regex on it matches the
 * wrong patient: `Karim Speedwell 2` (a retry's name) also matches the first attempt's row, whose next cell starts `24 Dec ...`.
 * That only shows on a retry, and it is how RX17 opened the other patient's menu and found no *Send prescription* in it. The
 * patient's own button carries the name alone, so the row is the one that holds it.
 */
async function rowOf(page: Page, name: string) {
  const row = page.getByRole('row').filter({ has: page.getByRole('button', { name, exact: true }) }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  return row;
}

/**
 * A row's action by its name: inline on the row, else under the overflow menu (the board keeps the primary actions
 * inline and the rest in the menu). The overflow button on this board is the waiting table's own, and since 2026-12-31
 * it is named by its column - `waiting.columns.actions`, "Actions" - rather than `waiting.actions.more` ("More
 * actions"), which the table no longer passes. It is not `hub.actions.more` ("More"), the patient hub's own menu,
 * which never renders on this board.
 */
async function boardAction(page: Page, row: Locator, name: string) {
  const inline = row.getByRole('button', { name, exact: true });
  if (await inline.count()) {
    await inline.first().click();
    return;
  }
  await row.getByRole('button', { name: t('en', 'waiting.columns.actions'), exact: true }).click();
  await page.getByRole('menuitem', { name, exact: true }).or(page.getByRole('button', { name, exact: true })).first().click();
}
