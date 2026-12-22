// 079 (#389): the two steps a check-in is made of, in one place.
//
// `Register and check in` is two dialogs, not one: the button opens *Walk-in check-in* (the doctor, the fee, *Check in*), and only then does the
// payment dialog with `input[name="amount"]` open. The front-desk spec drove that sequence first; the viewport spec needs the same thing and a
// second copy of it is a second thing to get wrong - which is exactly what happened (#395: a version that clicked the register button and then
// looked for the amount field, and found the check-in dialog instead).
//
// All three are the front-desk spec's own, moved here unchanged: `registerPatient` is the form, `chooseDoctor` and `payTheFee` are the two dialogs
// a check-in is made of.
import type { Locator, Page } from '@playwright/test';
import { expect, closeDialog } from './fixtures';

/** Registers a patient through the registration form. `submit` is the button: *Register Patient*, or *Register and check in*, which then opens the
 *  walk-in dialog on the patient's own page. Leaves the page on the patient's hub. */
export async function registerPatient(page: Page, patient: { first: string; last: string; phone: string }, submit: 'Register Patient' | 'Register and check in') {
  await page.goto('/patients/new');
  await page.locator('input[name="first_name"]').fill(patient.first);
  await page.locator('input[name="last_name"]').fill(patient.last);
  await page.locator('input[name="phone"]').fill(patient.phone);
  await page.locator('input[name="date_of_birth"]').fill('1992-05-04');
  await page.getByRole('radio', { name: 'Female', exact: true }).click();
  await page.getByRole('button', { name: submit, exact: true }).click();
  await page.waitForURL(/\/patients\/[0-9a-f-]{36}/);
}

/** The provider the walk-in is for. The suite's clinic has one, created by `critical-path.spec.ts`. */
const DOCTOR = 'Dana Khan';

/** The walk-in dialog's doctor: the only provider is chosen for you; with several, pick ours. */
export async function chooseDoctor(dialog: Locator) {
  const select = dialog.locator('select[name="walk_in_provider"]');
  await expect(select.locator('option', { hasText: DOCTOR })).toHaveCount(1);
  const label = (await select.locator('option', { hasText: DOCTOR }).textContent())?.trim() ?? DOCTOR;
  await select.selectOption({ label });
}

/** The payment dialog a check-in opens: the fee (VAT included) is filled in — save it as it is. */
export async function payTheFee(page: Page) {
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('input[name="amount"]')).toHaveValue(/^1\d\d(\.\d\d)?$/);
  // The save before this one leaves a success toast in the top layer, over this dialog's footer button. Without this
  // the click retries until it times out and the step fails with the button "visible, enabled and stable" (run
  // 49499579038: 30s, then 12 specs behind this one never ran).
  await dialog.getByRole('button', { name: /^(Issue and save payment|Save payment)$/ }).click();
  await expect(page.getByTestId('payment-saved')).toBeVisible();
  await closeDialog(page);
}
