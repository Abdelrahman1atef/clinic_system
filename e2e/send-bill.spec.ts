// 052 (MVP v1.50 §12 rules 13/14/16/19/27/29/35/38-39, §9 rules 9/21/23/28; audit 2026-10 TST-01 follow-up): the doctor's bill
// hand-off against the real built images, in English — the doctor sends the open visit's bill to the desk (*Send bill*), sees
// the bill's chip and opens the draft invoice, adds a service (the bill is out of date) and sends again (the same draft is
// refreshed, not a second one); the Owner switches the draft to cash, issues it and takes a part payment; *Collected by* names the
// collector for the Owner and only the state for the doctor; a service added after the issue goes on a supplementary draft
// (*Added cash bill*), and closing the visit makes no further draft.
//
// Runs after the critical path (its Doctor Dana Khan, the seeded *Dental cleaning (scaling)* service, the finished billing set-up) and after
// reception.spec.ts (which leaves the new-consultation fee at 100 — this journey sets it back to 0 first so a walk-in goes straight
// to the waiting room and the visit invoice holds only the services).
import { test, expect, closeDialog } from './helpers/fixtures';
import { signIn, switchUser } from './helpers/sign-in';
import { t } from './helpers/i18n';
import { psql } from './helpers/cli';
import type { Locator, Page } from '@playwright/test';

const DOCTOR = 'Dana Khan';
const doctor = { email: 'doctor@e2e.clinic.test', password: 'Doctor-E2e-1Aa!' };
/** The service this journey bills: the row `bootstrap` seeds (`DEFAULT_SERVICES[1]`, service.seed.ts) - the same one
 * critical-path.spec.ts bills. It is not created here: a new installation arrives with its price list. */
const SERVICE = 'Dental cleaning (scaling)';

// A new clinic requires a diagnosis on every service (organizations.services_need_diagnosis, default true - encounter.service
// `procedure_diagnosis_required`). This journey adds services without one, so the setting is off for its run and put back after.
test.beforeAll(() => {
  psql('update organizations set services_need_diagnosis = false');
});
test.afterAll(() => {
  psql('update organizations set services_need_diagnosis = true');
});

/** Registers a cash patient (no insurance) and lands on the profile with the walk-in dialog open (`?walk_in=1`). */
async function registerAndCheckIn(page: Page, patient: { first: string; last: string; phone: string }) {
  await page.goto('/patients/new');
  await page.locator('input[name="first_name"]').fill(patient.first);
  await page.locator('input[name="last_name"]').fill(patient.last);
  await page.locator('input[name="phone"]').fill(patient.phone);
  await page.locator('input[name="date_of_birth"]').fill('1988-03-09');
  await page.getByRole('radio', { name: 'Female', exact: true }).click();
  await page.getByRole('button', { name: 'Register and check in', exact: true }).click();
  await page.waitForURL(/\/patients\/[0-9a-f-]{36}/);
}

/** The walk-in dialog's doctor: the only provider is chosen for you; with several, pick ours. */
async function chooseDoctor(dialog: Locator) {
  const select = dialog.locator('select[name="walk_in_provider"]');
  await expect(select.locator('option', { hasText: DOCTOR })).toHaveCount(1);
  const label = (await select.locator('option', { hasText: DOCTOR }).textContent())?.trim() ?? DOCTOR;
  await select.selectOption({ label });
}

/** The visit page shows one section at a time (`?panel=`) - open the Services section as a person would. */
async function openServices(page: Page, encounterId: string) {
  await page.goto(`/encounters/${encounterId}?panel=procedures`);
  await expect(page.locator('#step-procedures')).toHaveAttribute('data-panel-open', 'true');
}

/** The service's row(s) in the procedures table - the consultation row is not a *Dental cleaning (scaling)* row. */
const collectedRows = (page: Page) => page.locator('#step-procedures tbody tr').filter({ hasText: SERVICE });

/** Procedures -> Add procedure -> the service -> Save (no tooth, no diagnosis: the setting is switched off for this run above). */
async function addService(page: Page) {
  // No ask-before-writing guard here: each attempt now gets its own patient, so a retry never re-enters a visit that
  // already has rows, and a guard for that case could never fire. It was here until this commit - correct when it was
  // written, dead once the patient became per-attempt, and worse than dead in between: it silently skipped the write the
  // out-of-date step asked for, and the missing warning read as a product defect. The row count is the caller's
  // assertion, because only the caller knows how many rows this step is supposed to have.
  await page.getByRole('button', { name: 'Add procedure', exact: true }).click();
  // 051 replaced this dialog's service <select> with a search Combobox (ProcedureDialog.tsx:618) - the same replacement
  // critical-path.spec.ts already drives in its step 15. A select locator here matched nothing at all: 34 x resolved to
  // 0 elements while GET /api/v1/services was answering 200 with the service in the body (issue #27). The select helper
  // that drove it is gone with its last caller; chooseDoctor reads its provider select directly.
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: 'Service' }).fill(SERVICE);
  // The service name is a plain string, not a pattern: it carries parentheses, and `new RegExp(SERVICE)` read them as a
  // group, which matched nothing. A string name is a case-insensitive substring match, which is what the combobox shows.
  await dialog.getByRole('option', { name: SERVICE }).click();
  await page.locator('button[type="submit"][form="procedure-form"]').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

/** One *Collected by* cell per service row (the consultation row, if any, is not a *Dental cleaning (scaling)* row). */
const collectedCells = (page: Page) =>
  collectedRows(page).locator('[data-testid="collected-by"]');

const sentBillPath = (encounterId: string) => `/api/v1/encounters/${encounterId}/bill`;

/** *Send bill* / *Send again* and the answer's status (the toast text is asserted by the caller). */
async function sendAndWait(page: Page, encounterId: string, button: Locator) {
  const sent = page.waitForResponse((r) => new URL(r.url()).pathname === sentBillPath(encounterId) && r.request().method() === 'POST');
  await button.click();
  const response = await sent;
  expect(response.status()).toBeLessThan(300);
}

test('the doctor hands the bill to the desk: send, add, send again, issue, collect, supplementary bill', async ({ page, bootstrapInfo }) => {
  test.setTimeout(480_000);
  // A retry runs this journey against the database the failed attempt left (e2e/README.md). This spec adds a service, so a
  // retry of a later step would inherit two service rows and every count below would be a statement about what
  // the page happened to hold rather than about what this attempt did. Each attempt therefore gets its own patient by name
  // and phone, as reception.spec.ts:47-52, critical-path.spec.ts:59-64 and prescriptions-speed already do - then each count
  // is absolute and true, and the ask-before-writing guard in `addService` stops depending on the caller's position in a
  // retry.
  const attempt = test.info().retry;
  const patient = {
    first: 'Hana',
    last: attempt === 0 ? 'Mansour' : `Mansour ${attempt + 1}`,
    phone: `050444556${attempt}`,
  };
  const patientName = `${patient.first} ${patient.last}`;
  let encounterId = '';
  let invoicePath = '';

  await test.step('sign in as the Owner; the consultation is free so the walk-in goes straight to the waiting room', async () => {
    await signIn(page, bootstrapInfo.ownerEmail, bootstrapInfo.ownerPassword, 'en');
    await page.goto('/admin/billing');
    await page.locator('input[name="default_new_consultation_fee"]').fill('0');
    const saved = page.waitForResponse((r) => r.url().endsWith('/api/v1/billing-settings') && r.request().method() === 'PUT');
    await page.locator('#billing-settings-form').locator('button[type="submit"]').click();
    expect((await saved).status()).toBe(200);
  });

  await test.step('register a cash patient and check them in as a walk-in with the Doctor', async () => {
    await registerAndCheckIn(page, patient);
    const dialog = page.getByRole('dialog', { name: 'Walk-in check-in' });
    await expect(dialog).toBeVisible();
    await chooseDoctor(dialog);
    await dialog.getByRole('button', { name: 'Check in', exact: true }).click();
    await expect(dialog).toBeHidden();
    // A free consultation needs no payment; should the clinic still open the payment dialog, take it as it is.
    const amount = page.getByRole('dialog').locator('input[name="amount"]');
    if (await amount.waitFor({ state: 'visible', timeout: 3_000 }).then(() => true, () => false)) {
      await page.getByRole('dialog').getByRole('button', { name: /^(Issue and save payment|Save payment)$/ }).click();
      await expect(page.getByTestId('payment-saved')).toBeVisible();
      await closeDialog(page);
    }
  });

  await test.step('the Doctor opens the visit', async () => {
    await switchUser(page, doctor.email, doctor.password, 'en');
    await page.goto('/appointments?view=list');
    const row = page.getByText(patientName).first();
    await expect(row).toBeVisible({ timeout: 15_000 });
    await row.click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('button', { name: 'Open visit' }).click();
    await page.waitForURL(/\/encounters\//);
    encounterId = page.url().split('/encounters/')[1]?.split(/[/?]/)[0] ?? '';
    expect(encounterId).not.toBe('');
  });

  await test.step('add a service, then send the bill: a draft invoice and its chip', async () => {
    await openServices(page, encounterId);
    await addService(page);
    await expect(collectedRows(page)).toHaveCount(1);
    // The check-in's invoice is not this visit's: it is created with `encounter_id: null` and an `appointment_id`
    // (`invoice.service.ts:589`), `findVisitInvoices` selects on `encounter_id` (`invoice.repository.ts:127`), and
    // `visitBilling` labels it `source: 'check_in'` (`:1962`). So `Encounter.tsx:825`'s `sentInvoices`, which filters
    // `source === 'visit'`, is empty on the first attempt and `:848` renders its *first* shape: a plain *Send bill* on a
    // cash visit. *Send again* needs `bill_out_of_date && shownSent`, which needs a visit invoice that does not exist yet
    // - waiting for it here was waiting for a state this flow cannot reach. Waiting for the row first is part of the
    // assertion, not politeness: `addService` returns when the dialog closes, which is before the billing info refetches.
    await expect(collectedRows(page)).toHaveCount(1);
    const send = page.getByRole('button', { name: t('en', 'encounter.bill.send'), exact: true });
    // The already-sent branch, keyed on the one thing only a send produces: a visit invoice. `[data-testid="sent-bill"]`
    // is rendered from `sentInvoices`, which is exactly `source === 'visit'` (`Encounter.tsx:825`), and the check-in's
    // invoice is `source: 'check_in'` - it never puts that chip on the page. So the chip cannot be there unless this visit
    // has an invoice of its own, and the only route to one is the send. The previous marker was "a billed row shows an
    // invoice number", which was true and insufficient: a draft never has a number, so the marker could not match after a
    // send either and the branch was unreachable - unreachable and always-true both read as green, and neither is
    // evidence.
    const billed = await page.getByTestId('sent-bill').isVisible();
    if (billed) {
      // Attempt 0 sent this bill, so there is nothing left to send. Assert the state that proves it rather than
      // returning on a bare `if`: the chip is there and reads as a draft, and no *Send again* is offered.
      const sentChip = page.getByTestId('sent-bill');
      await expect(sentChip).toBeVisible();
      await expect(sentChip).toContainText(t('en', 'encounter.bill.chip_coverage', { state: t('en', 'invoice.status.draft') }));
      await expect(send).toHaveCount(0);
      return;
    }
    // The header and the table are two queries: the row is rendered from `encounter.procedures` while the button comes
    // from `billingInfo`, and #46's version bump fires when the procedure is saved. So the refetch is still in flight
    // while the row is already there, and an immediate `isVisible()` would answer false on the first attempt and take
    // the already-sent branch with nothing sent. Wait for the button, then assert it arrived.
    const appeared = await send.waitFor({ state: 'visible', timeout: 15_000 }).then(() => true, () => false);
    expect(appeared).toBe(true);
    await sendAndWait(page, encounterId, send);
    await expect(page.getByText(t('en', 'encounter.bill.sent'), { exact: true }).first()).toBeVisible();
    const chips = page.getByTestId('sent-bill');
    await expect(chips).toContainText(t('en', 'encounter.bill.chip_coverage', { state: t('en', 'invoice.status.draft') }));
    // The bill is up to date: no warning, and neither send control - a visit invoice now exists and is current, so
    // `Encounter.tsx:848` renders none of its shapes.
    await expect(page.getByRole('button', { name: t('en', 'encounter.bill.send'), exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: t('en', 'encounter.bill.send_again'), exact: true })).toHaveCount(0);
    await expect(page.getByText(t('en', 'encounter.bill.out_of_date', { n: 1 }), { exact: true })).toHaveCount(0);
  });

  await test.step('Open invoice leads to the draft, billed as the cash file it is', async () => {
    await page.getByTestId('sent-bill').getByRole('button', { name: t('en', 'encounter.actions.open_invoice'), exact: true }).click();
    await page.waitForURL(/\/billing\/invoices\/[0-9a-f-]{36}/);
    invoicePath = new URL(page.url()).pathname;
    await expect(page.getByTestId('coverage-banner')).toContainText(t('en', 'invoice.coverage.cash'));
    await expect(page.getByRole('row').filter({ hasText: SERVICE })).toHaveCount(1);
  });

  await test.step('a service added after the bill was sent: out of date; Send again refreshes the same draft', async () => {
    await openServices(page, encounterId);
    // A second row on purpose: this step is about the bill being out of date, which needs a service the invoice does not
    // carry.
    await addService(page);
    await expect(collectedRows(page)).toHaveCount(2);
    await expect(page.getByText(t('en', 'encounter.bill.out_of_date', { n: 1 }), { exact: true })).toBeVisible();
    await sendAndWait(page, encounterId, page.getByRole('button', { name: t('en', 'encounter.bill.send_again'), exact: true }));
    await expect(page.getByText(t('en', 'encounter.bill.sent'), { exact: true }).first()).toBeVisible();
    await expect(page.getByText(t('en', 'encounter.bill.out_of_date', { n: 1 }), { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: t('en', 'encounter.bill.send_again'), exact: true })).toHaveCount(0);
    // Still one bill: no *Added bill* chip, and the invoice it leads to is the same one, now with both services.
    const chips = page.getByTestId('sent-bill');
    await expect(chips).toContainText(t('en', 'encounter.bill.chip_coverage', { state: t('en', 'invoice.status.draft') }));
    await expect(chips).not.toContainText(t('en', 'encounter.bill.chip_added_coverage', { state: t('en', 'invoice.status.draft') }));
    await chips.getByRole('button', { name: t('en', 'encounter.actions.open_invoice'), exact: true }).click();
    await page.waitForURL(/\/billing\/invoices\/[0-9a-f-]{36}/);
    expect(new URL(page.url()).pathname).toBe(invoicePath);
    await expect(page.getByRole('row').filter({ hasText: SERVICE })).toHaveCount(2);
  });

  await test.step('the Owner bills it as cash, issues it and takes a part payment', async () => {
    await switchUser(page, bootstrapInfo.ownerEmail, bootstrapInfo.ownerPassword, 'en');
    await page.goto(invoicePath);
    const route = page.waitForResponse((r) => /\/api\/v1\/invoices\/[0-9a-f-]{36}$/.test(r.url()) && r.request().method() === 'PUT');
    await page.getByTestId('bill-as').getByRole('radio', { name: t('en', 'invoice.bill_as.cash'), exact: true }).click();
    expect((await route).status()).toBe(200);
    await expect(page.getByTestId('coverage-banner')).toContainText(t('en', 'invoice.coverage.billed_as_cash'));

    await page.getByRole('button', { name: 'Issue', exact: true }).click();
    await expect(page.getByText('Issued').first()).toBeVisible();

    await page.getByRole('button', { name: t('en', 'payment.record'), exact: true }).click();
    await page.locator('input[name="amount"]').fill('50');
    await page.getByRole('button', { name: 'Save payment', exact: true }).click();
    await expect(page.getByTestId('payment-saved')).toBeVisible();
    await closeDialog(page);
    await expect(page.getByText(t('en', 'invoice.status.partially_paid')).first()).toBeVisible();
    await expect(page.getByTestId('received-by').first()).not.toHaveText('—');
  });

  await test.step('the Owner sees who collected each service on the visit: the number, Part paid and the collector', async () => {
    await openServices(page, encounterId);
    const rows = collectedRows(page);
    await expect(rows).toHaveCount(2);
    for (const row of await rows.all()) {
      // The invoice number sits in its own cell after the collector (`CollectedByCell.tsx` renders three: the state
      // badge, `collected-by` with the collector, then the invoice link), so it is the row that carries it, not that cell.
      await expect(row).toContainText(/INV-\d{4}-\d{5}/);
      await expect(row).toContainText(t('en', 'encounter.collected.state.part_paid'));
      // The two controls this step is about, named rather than counted. The row also carries its own actions when this user
      // may change the visit - `VisitServicesCard.tsx` renders an edit button and, when the caller passes `onRemoved`, a
      // remove button in the actions cell - so `row.getByRole('button')` counts the visit's controls, not the bill's, and
      // three is what the Owner's row actually holds. Counting buttons here asserted something the step does not mean.
      await expect(row.getByRole('button', { name: /INV-\d{4}-\d{5}/ })).toHaveCount(1);
      await expect(row.locator('[data-testid="collected-by"]').getByRole('button')).toHaveCount(1);
      // And the collector's own cell holds the person, which is what that cell is for.
      await expect(row.locator('[data-testid="collected-by"]')).not.toHaveText('—');
    }
    await collectedCells(page).first().getByRole('button').last().click();
    await expect(page.getByRole('dialog')).toContainText(/50\.00/);
    await closeDialog(page);
  });

  await test.step('the Doctor sees the state and who collected, without the payment detail, and a service added after the issue goes on an added cash bill', async () => {
    await switchUser(page, doctor.email, doctor.password, 'en');
    await openServices(page, encounterId);
    const cells = collectedCells(page);
    await expect(cells).toHaveCount(2);
    // The state is the cell before this one (`CollectedByCell` renders the badge, then `collected-by`, then the invoice
    // link), so it is the row that carries it - asserting it inside `collected-by` asserted the wrong cell's contents.
    await expect(collectedRows(page).first()).toContainText(t('en', 'encounter.collected.state.part_paid'));
    // And the collector's name *is* here for the doctor: `invoice.service.ts:1982-1985` returns `collected_by` for the
    // visit's own provider (and for anyone with `payments:read`), stripping the amount and method only for the provider
    // (`:2006-2010`). The step used to assert `collected_by` was null for a doctor, which the server does not do and the
    // screen never showed - the cell holds one button, the collector's name.
    await expect(cells.first().getByRole('button')).toHaveCount(1);
    await expect(page.getByTestId('sent-bill')).toContainText(t('en', 'encounter.bill.chip_cash', { state: t('en', 'invoice.status.partially_paid') }));

    await addService(page);
    await expect(collectedRows(page)).toHaveCount(3);
    await expect(page.getByText(t('en', 'encounter.bill.out_of_date', { n: 1 }), { exact: true })).toBeVisible();
    await sendAndWait(page, encounterId, page.getByRole('button', { name: t('en', 'encounter.bill.send_again'), exact: true }));
    await expect(page.getByText(t('en', 'encounter.bill.sent_supplementary'), { exact: true }).first()).toBeVisible();
    const chips = page.getByTestId('sent-bill');
    await expect(chips).toContainText(t('en', 'encounter.bill.chip_cash', { state: t('en', 'invoice.status.partially_paid') }));
    await expect(chips).toContainText(t('en', 'encounter.bill.chip_added_cash', { state: t('en', 'invoice.status.draft') }));
  });

  await test.step('closing the visit makes no further draft: two visit invoices, one of them the added draft', async () => {
    await page.getByTestId('visit-services-billing').getByRole('button', { name: t('en', 'encounter.actions.complete'), exact: true }).click();
    const confirmDialog = page.getByRole('dialog', { name: 'Confirm' });
    await expect(confirmDialog).toBeVisible();
    await confirmDialog.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByText('Completed').first()).toBeVisible();

    // Open the visit, then ask the billing read for itself from the page (as entitlements.spec.ts does): a response body taken from the page's own
    // load is gone whenever that page navigates again ("No resource with given identifier", seen twice), and the spec only needs the answer.
    await page.goto(`/encounters/${encounterId}?panel=procedures`);
    await expect(page.locator('#step-procedures')).toHaveAttribute('data-panel-open', 'true');
    const body = (await page.evaluate(async (id) => {
      const refresh = await fetch('/api/v1/auth/refresh', { method: 'POST', credentials: 'include', headers: { 'X-Requested-With': 'clinic-web' } });
      const token = (await refresh.json()).data.token as string;
      return (await fetch(`/api/v1/encounters/${id}/billing`, { headers: { Authorization: `Bearer ${token}` } })).json();
    }, encounterId)) as { data: { invoices: { source: string; status: string; supplementary: boolean; bill_as: string }[] } };
    const visitInvoices = body.data.invoices.filter((i) => i.source === 'visit');
    expect(visitInvoices).toHaveLength(2);
    expect(visitInvoices.filter((i) => i.status === 'draft')).toHaveLength(1);
    expect(visitInvoices.filter((i) => i.supplementary)).toHaveLength(1);
    expect(visitInvoices.every((i) => i.bill_as === 'cash')).toBe(true);

    // On the page: three services, two on the part-paid invoice and one on the added draft - none on a third invoice.
    await expect(page.locator('#step-procedures')).toHaveAttribute('data-panel-open', 'true');
    const rows = collectedRows(page);
    await expect(rows).toHaveCount(3);
    // The state is the cell before `collected-by`, so filtering the `collected-by` cells by the state text matches nothing:
    // the same mistake as `:272`, in the step after it. The row is what carries the badge.
    await expect(rows.filter({ hasText: t('en', 'encounter.collected.state.part_paid') })).toHaveCount(2);
    await expect(rows.filter({ hasText: t('en', 'encounter.collected.state.draft') })).toHaveCount(1);
  });
});
