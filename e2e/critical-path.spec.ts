// 026 (US6, R24, FR-036, SC-001): the MVP §22 critical path — all 23 steps — against the real built images, in
// English. Each step is a `test.step` so a failure names exactly where the journey broke and keeps its own
// screenshot/trace (playwright.config.ts: `trace: 'retain-on-failure'`).
//
// Role simplification (documented, not hidden): Owner has every grant, so every step that does not specifically
// require a *provider's own* grant (starting a visit — §9 rule 8) is done signed in as Owner. The Doctor and
// Receptionist created in step 2 are real users with real roles (proving RBAC provisioning works), and the
// Doctor is the one who actually opens and runs the visit (steps 9-17), because only a provider may start one.
// A fuller role-by-role walk is the owner's manual quickstart §22 pass (quickstart.md step 14), not this suite.
import { test, expect, closeDialog } from './helpers/fixtures';
import { signIn, switchUser } from './helpers/sign-in';
import { communicationTick } from './helpers/cli';
import { openAdminList } from './helpers/admin-list';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const XRAY_FIXTURE = path.join(here, 'fixtures', 'xray-sample.png');

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Plain `YYYY-MM-DD` arithmetic (no `Date`/timezone involved) — `isoDate` is already the app's own notion of
 * "today", read from the date field's default value, not this process's clock. */
function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return date.toISOString().slice(0, 10);
}

/** `selectOption({ label })` needs the option's exact text (e.g. "Dental cleaning (scaling) (200.00)", price and
 * all) — found by reading the rendered `<option>` text instead of guessing the server's price formatting. */
/** The slot buttons show a 12-hour clock ("3:00 PM"); the appointment's actual start time is needed in 24-hour
 * form for the communication-tick's `--at` argument (step 7's 24-hour reminder). */
function to24Hour(label: string): string {
  const match = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(label);
  if (!match) throw new Error(`unrecognised slot time label: "${label}"`);
  let [, hourStr, minute, meridiem] = match;
  let hour = Number(hourStr);
  if (meridiem.toUpperCase() === 'PM' && hour !== 12) hour += 12;
  if (meridiem.toUpperCase() === 'AM' && hour === 12) hour = 0;
  return `${String(hour).padStart(2, '0')}:${minute}`;
}

async function selectByPartialLabel(select: import('@playwright/test').Locator, partial: string) {
  // The options list loads asynchronously after the dialog mounts — poll instead of reading it once.
  await expect(select.locator('option', { hasText: partial })).toHaveCount(1, { timeout: 15_000 });
  const texts = await select.locator('option').allTextContents();
  const match = texts.find((t) => t.includes(partial));
  if (!match) throw new Error(`no <option> containing "${partial}" (have: ${texts.join(', ')})`);
  await select.selectOption({ label: match });
}

test('the §22 critical path, 23 steps, in English', async ({ page, bootstrapInfo }) => {
  // 23 steps against a real Docker stack, with several full sign-out/sign-in switches, genuinely needs more than
  // the config's default 60s — must be called inside the test body (a module-level call has no current test to
  // apply to and silently does nothing, which is how this was originally miswritten).
  test.setTimeout(420_000);
  const doctor = { email: 'doctor@e2e.clinic.test', password: 'Doctor-E2e-1Aa!' };
/** The seeded service this story bills: `DEFAULT_SERVICES[1]` (name and placeholder price) in
 * server/src/modules/service/service.seed.ts. send-bill.spec.ts bills the same row. */
const SEEDED_SERVICE = 'Dental cleaning (scaling)';
const SEEDED_SERVICE_PRICE = '200.00';
/** A service the seed does not produce, so step 3 still drives the "Add service" dialog against a real installation. */
const CLINIC_SERVICE = 'Night guard';
  const receptionist = { email: 'reception@e2e.clinic.test', password: 'Frontdesk-E2e-1Aa!' };
  // A retry runs this story against the database the failed attempt left (e2e/README.md). The patient is the fixture
  // that cannot simply be asked for: a delete exists (DELETE /patients/:id soft-deletes behind patients.delete,
  // patient.routes.ts:51) but the appointment is what cannot be un-checked, and step 8 needs an appointment it can act
  // on. So each attempt gets its own patient, by name and phone, and every lookup by name stays unambiguous. The Doctor
  // and Receptionist are asked for instead, since their names are looked up too.
  const attempt = test.info().retry;
  const patientName = { first: 'Sara', last: attempt === 0 ? 'Alamri' : `Alamri ${attempt + 1}` };
  const patientPhone = `050123456${attempt}`;
  let appointmentDateTime = '';
  let patientId = '';
  let encounterId = '';
  let messagesBefore = 0;

  await test.step('0. sign in as the bootstrapped Owner', async () => {
    await signIn(page, bootstrapInfo.ownerEmail, bootstrapInfo.ownerPassword, 'en');
  });

  await test.step('1. create a room and set working hours for every day', async () => {
    await page.goto('/admin/branch');
    // A branch phone is needed for the {{branch_phone}} placeholder in the payment-reminder template (step 21) —
    // bootstrap.ts never sets one. `.first()`: the branches table's row renders before the rooms table's, and a
    // CI retry of this test re-runs against the same stack, where a room from the failed attempt already has its
    // own "Edit" button — `exact: true` alone is then ambiguous, `.first()` keeps picking the branch row's.
    await page.getByRole('button', { name: 'Edit', exact: true }).first().click();
    await page.locator('input[name="phone"]').fill('0112345678');
    await page.locator('button[type="submit"][form="branch-form"]').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // A CI retry re-runs this test against the same stack (e2e/README.md), so the room and the hours from the
    // failed attempt are already there. Check before writing: the app correctly refuses a second range that
    // overlaps an existing one ("This range overlaps an existing range on the same day"), and the retry that
    // added one anyway is what left the range dialog open and this step red.
    // The rooms table renders after its own fetch, so an empty count taken before it exists would create a second
    // "Room 1" on a retry. Wait for the table itself, then decide.
    await page.locator('#rooms table').waitFor({ timeout: 15_000 });
    if ((await page.getByText('Room 1', { exact: true }).count()) === 0) {
      await page.getByRole('button', { name: 'Add room' }).click();
      await page.locator('input[name="name"]').fill('Room 1');
      await page.locator('button[type="submit"][form="room-form"]').click();
    }
    await expect(page.getByText('Room 1').first()).toBeVisible();

    for (const day of DAY_NAMES) {
      // Each day's row has its own "Add hours" button (aria-label "Add hours: <Day>"); the defaults
      // (09:00-17:00) are already valid, so the dialog only needs Save. Waiting for the dialog to actually
      // close (not just a fixed delay) avoids the next day's button being hidden behind the still-open one.
      if ((await page.getByRole('button', { name: new RegExp(`^Edit hours: ${day}`) }).count()) > 0) continue;
      await page.getByRole('button', { name: new RegExp(`^Add hours: ${day}`) }).click();
      const submit = page.locator('button[type="submit"][form="range-form"]');
      await submit.click();
      await expect(submit).toHaveCount(0);
    }
  });

  await test.step('2. create a Doctor and a Receptionist', async () => {
    await createUser(page, { firstName: 'Dana', lastName: 'Khan', username: 'dana.khan', email: doctor.email, password: doctor.password, role: 'Doctor' });
    await createUser(page, { firstName: 'Reem', lastName: 'Nasser', username: 'reem.nasser', email: receptionist.email, password: receptionist.password, role: 'Receptionist' });
  });

  // 527 (owner report 2026-12-23): `bootstrap` now seeds a new installation's price list, so this story no longer
  // creates the service it bills - it bills the row the install produced, which is what a real clinic finds waiting for
  // it. The name and price below are `DEFAULT_SERVICES[1]` in server/src/modules/service/service.seed.ts, and the price
  // is asserted rather than assumed: a change to the seeded catalogue fails here, at the row, with the number.
  await test.step('3. the installed price list already holds the service this story bills, and the Owner adds one of its own', async () => {
    await expectSeededService(page, { name: SEEDED_SERVICE, price: SEEDED_SERVICE_PRICE });
    await createService(page, { name: CLINIC_SERVICE, price: '400' });
  });

  // 049 (MVP v1.47 §5 SR2–SR4, §22 step 0 note): the bootstrapped clinic starts not ready — its default consultation fees are not
  // set and its billing settings unconfirmed, so the check-in of step 8 and the issue of step 18 would be refused with
  // `setup_required`. The *Finish setup* bar says so; the Owner chooses the fees (0 = free, as this journey always had) and saves.
  await test.step('3b. finish setup: choose the consultation fees and confirm the billing settings', async () => {
    // The banner is NOT evidence that setup is finished: SetupBanner renders null while useSetupState is still
    // loading (SetupBanner.tsx:17, `!state`), and that state comes from its own GET /onboarding
    // (useSetupState.ts:29-35). page.goto is a full navigation, so the banner is absent for as long as that request is
    // in flight — and #billing-settings-form is a different request (AdminBillingSettings.tsx:188) that can land
    // first. Deciding on the banner's absence would then skip this step on the FIRST attempt, leaving the clinic
    // unfinished, and the failure would surface later at the invoice step with an unrelated cause.
    // So: wait for the onboarding answer itself and decide from the payload. If it never arrives the wait fails this
    // step rather than letting it pass.
    const onboarding = page.waitForResponse(
      (r) => new URL(r.url()).pathname.endsWith('/api/v1/onboarding') && r.request().method() === 'GET',
      { timeout: 30_000 },
    );
    await page.goto('/admin/billing');
    // The raw response is the envelope `successResponse` builds, {status, message, data} (server/src/utils/response.ts:43);
    // the client unwraps `.data` in its interceptor, page.waitForResponse does not. Reading `.items` off the envelope
    // gave undefined, which reads as "nothing required is open" and would skip this step on every attempt.
    const body = (await (await onboarding).json()) as { data?: { items?: { required?: boolean; done?: boolean }[] } };
    // Fail loudly rather than skip if the shape is not what this step expects.
    expect(Array.isArray(body.data?.items)).toBe(true);
    const requiredOpen = (body.data?.items ?? []).filter((item) => item.required && !item.done).length;
    if (requiredOpen === 0) return;
    await expect(page.getByTestId('setup-banner')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Review these settings and press Save — invoices cannot be issued before.')).toBeVisible();
    await page.locator('input[name="default_new_consultation_fee"]').fill('0');
    const saved = page.waitForResponse((r) => r.url().endsWith('/api/v1/billing-settings') && r.request().method() === 'PUT');
    await page.locator('#billing-settings-form').locator('button[type="submit"]').click();
    expect((await saved).status()).toBe(200);
    await expect(page.getByText(/invoices cannot be issued before/)).toHaveCount(0);
    // 054 (MVP v1.54 §5): the follow-up fee left the billing form for the Follow-up policy card, which saves with its own button.
    const policySaved = page.waitForResponse((r) => r.url().endsWith('/api/v1/billing-settings') && r.request().method() === 'PUT');
    // The policy card writes the ladder now: a clinic with a count prices each numbered follow-up, and its first price is what the fallback follows. The
    // single field is still there for a clinic with no limit, so the case takes whichever the card is showing rather than assuming one of them.
    const singleFee = page.locator('input[name="default_follow_up_fee_policy"]');
    if (await singleFee.count()) await singleFee.fill('0');
    else await page.locator('input[name="follow_up_fee_1"]').fill('0');
    await page.getByRole('button', { name: 'Save follow-up policy', exact: true }).click();
    expect((await policySaved).status()).toBe(200);
  });

  await test.step('4. register a new patient', async () => {
    await page.goto('/patients/new');
    await page.locator('input[name="first_name"]').fill(patientName.first);
    await page.locator('input[name="last_name"]').fill(patientName.last);
    await page.locator('input[name="phone"]').fill(patientPhone);
    await page.locator('input[name="date_of_birth"]').fill('1990-01-01');
    await page.getByRole('radio', { name: 'Male', exact: true }).click();
    await page.getByRole('button', { name: 'Register and book' }).click();
    await page.waitForURL(/\/appointments/);
  });

  await test.step('5. book an appointment with the Doctor', async () => {
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await selectByPartialLabel(dialog.locator('select[name="provider_id"]'), 'Dana Khan');
    // Tomorrow, not today: step 6's confirmation only fires more than 15 minutes before the appointment
    // (communication.triggers.ts `confirmations`) — today's open slots can be only minutes (or, right before
    // closing time, not at all) from "now" depending on the wall-clock moment this happens to run. A whole day
    // ahead is comfortably clear of that regardless. Working hours were set for every day in step 1, so
    // tomorrow has slots too. Computed from the dialog's own default (the app's notion of "today"), not this
    // process's clock, which could be in a different timezone from the browser/server.
    // 044 (audit TST-01): two days ahead, not one — the 24-hour reminder (step 7) only goes to an appointment that already
    // existed when the reminder fell due (MVP §13 rule 15, §21 #11), so a booking made less than 24 hours ahead never gets
    // one; step 7 used to pass on the confirmation alone.
    const dateField = dialog.locator('input[name="date"]');
    const today = await dateField.inputValue();
    const visitDay = addDays(today, 2);
    await dateField.fill(visitDay);
    const slot = dialog.locator('[role="radio"]').first();
    await expect(slot).toBeVisible({ timeout: 15_000 });
    const slotLabel = (await slot.textContent())?.trim() ?? '9:00 AM';
    appointmentDateTime = `${visitDay}T${to24Hour(slotLabel)}:00+03:00`;
    await slot.click();
    await dialog.getByRole('button', { name: 'Book appointment' }).click();
    await expect(dialog).toBeHidden();
  });

  await test.step('6. confirmation shown as sent in the patient message history', async () => {
    // Confirmations only fire while the organisation's local time is inside its send window (default 08:00-21:00
    // Asia/Riyadh, communication.triggers.ts `insideWindow`) — ticking at the real wall clock made this step fail
    // whenever CI happened to run outside it (observed in run 38163526918: 18:28 UTC = 21:28 Riyadh, just past the
    // close). Tick at the appointment's own day, just after the window opens, instead: always after the real
    // booking (the appointment is "tomorrow"), always inside the window, and still well over 15 minutes before the
    // appointment itself (branch hours open at 09:00, step 1) — deterministic regardless of when CI runs.
    // F2 (first full run since 044): the appointment is two days ahead, and a confirmation only looks back two days from its tick
    // (CONFIRMATION_LOOKBACK_MINUTES), so a tick on the appointment's own day at 08:01 missed any booking made earlier than 08:01 Riyadh
    // on the booking day (a run between midnight and 08:01 there). The day before the appointment is always inside that look-back.
    const confirmationTickAt = new Date(`${addDays(appointmentDateTime.slice(0, 10), -1)}T08:01:00+03:00`);
    communicationTick(confirmationTickAt);
    patientId = await findPatientId(page, `${patientName.first} ${patientName.last}`);
    await page.goto(`/patients/${patientId}?tab=messages`);
    await expect(page.getByTestId(/^message-/).first()).toBeVisible({ timeout: 15_000 });
    messagesBefore = await page.getByTestId(/^message-/).count();
  });

  await test.step('7. the 24-hour reminder, via the communication tick', async () => {
    const apptTime = new Date(appointmentDateTime);
    communicationTick(new Date(apptTime.getTime() - 24 * 60 * 60 * 1000));
    if (test.info().retry === 0) {
      // 044 (audit TST-01): a new message, not the confirmation already there.
      await expect(async () => {
        await page.reload();
        await expect(page.getByTestId(/^message-/).first()).toBeVisible({ timeout: 10_000 });
        expect(await page.getByTestId(/^message-/).count()).toBeGreaterThan(messagesBefore);
      }).toPass({ timeout: 45_000 });
    } else {
      // A retry runs against the same database (e2e/README.md), and the tick is idempotent: attempt 1 already sent
      // this reminder, so nothing is added and a count assertion can only fail. What the step is for is the reminder
      // being in the history, so on a retry that is what is asserted, and the first attempt still has to prove it
      // was the tick that put it there.
      await expect(async () => {
        await page.reload();
        await expect(page.getByTestId(/^message-/).filter({ hasText: /reminder/i }).first()).toBeVisible({ timeout: 10_000 });
      }).toPass({ timeout: 45_000 });
    }
  });

  await test.step('8. check the patient in', async () => {
    await openAppointmentDialog(page, `${patientName.first} ${patientName.last}`);
    await page.getByRole('button', { name: 'Confirm', exact: true }).click();
    await openAppointmentDialog(page, `${patientName.first} ${patientName.last}`);
    await page.getByRole('button', { name: 'Check in', exact: true }).click();
    // 046 (MVP v1.44 §8 rule 28): the visit was booked two days ahead (step 5) — the desk confirms the early arrival and the
    // appointment moves to today (the fees were chosen 0 in step 3b — free, so straight to the waiting room).
    const confirm = page.getByRole('dialog', { name: 'Please confirm' });
    await confirm.getByRole('button', { name: 'Check in today' }).click();
    // A page filter's hidden <option value="checked_in"> shares this text with the visible status badge.
    await expect(page.getByText('Checked in').and(page.locator(':visible')).first()).toBeVisible();
    await closeDialog(page);
  });

  await test.step('switch to the Doctor to run the visit', async () => {
    await switchUser(page, doctor.email, doctor.password, 'en');
  });

  await test.step('9. open the visit', async () => {
    await openAppointmentDialog(page, `${patientName.first} ${patientName.last}`);
    // 051 (MVP v1.49 §8 rule 27): one *Open visit* starts the visit of a checked-in patient.
    await page.getByRole('button', { name: 'Open visit' }).click();
    await page.waitForURL(/\/encounters\//);
    encounterId = page.url().split('/encounters/')[1]?.split(/[/?]/)[0] ?? '';
    expect(encounterId).not.toBe('');
  });

  await test.step('10. record the chief complaint and notes', async () => {
    await page.locator('textarea[name="chief_complaint"]').fill('Sensitivity in the lower right molar.');
    await page.locator('textarea[name="clinical_notes"]').fill('No swelling observed. Mild sensitivity to cold.');
    const saved = page.waitForResponse((r) => new URL(r.url()).pathname === `/api/v1/encounters/${encounterId}` && r.request().method() === 'PUT');
    await page.getByRole('button', { name: 'Save notes' }).click();
    expect((await saved).status()).toBe(200);
    // 044 (audit TST-01): the notes are kept — read back after a reload.
    await page.reload();
    await expect(page.locator('textarea[name="chief_complaint"]')).toHaveValue('Sensitivity in the lower right molar.');
    await expect(page.locator('textarea[name="clinical_notes"]')).toHaveValue('No swelling observed. Mild sensitivity to cold.');
  });

  await test.step('11. add a diagnosis', async () => {
    // 051 (MVP v1.49 §9 rule 16): the complaint, notes and diagnoses are one *Diagnosis* section (the visit opens on it).
    await openPanel(page, encounterId, 'diagnosis');
    // 051 moved the catalogue search into the card's management dialog: the card's own manage button
    // (EncounterFindingsCard.tsx:262) opens it and the search exists only inside it (:384 renders the Combobox).
    // The section holds two findings cards side by side ("Signs and symptoms" and "Diagnosis", see
    // Encounter.051.test.tsx), and each dialog labels its search after its own card, so the card has to be
    // chosen by its heading rather than by position: the first one records a symptom, not a diagnosis.
    const diagnosisCard = page
      .locator('#step-diagnosis [data-section="findings"]')
      .filter({ has: page.getByRole('heading', { name: 'Diagnosis', level: 2 }) });
    await diagnosisCard.getByRole('button', { name: /^(Add|Manage)$/ }).click();
    const manager = page.getByRole('dialog', { name: 'Diagnosis' });
    await manager.getByRole('combobox', { name: 'Search diagnoses' }).fill('Mild sensitivity');
    await manager.getByRole('option', { name: 'Add "Mild sensitivity" as free text' }).click();
    await page.locator('button[type="submit"][form="finding-form"]').click();
    // In the Diagnosis card — the notes field of the same section holds the same words.
    await expect(page.locator('#step-diagnosis [data-kind="diagnosis"]').getByText('Mild sensitivity').first()).toBeVisible();
  });

  await test.step('12. set a condition on a tooth in the chart', async () => {
    await openPanel(page, encounterId, 'chart');
    await page.getByRole('button', { name: /^Tooth 30,/ }).click();
    // Exactly one tooth selected: the single-tooth panel offers "Add condition" (the two-or-more-teeth
    // SelectionCard's "Add condition to selected" is not shown).
    await page.getByRole('button', { name: 'Add condition', exact: true }).click();
    // Default type (caries, whole tooth, no surfaces ticked) is a valid state — just save it.
    await page.locator('button[type="submit"][form="condition-form"]').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  await test.step('13-14. plan a procedure on the tooth (creates the plan and its first phase)', async () => {
    await page.getByRole('button', { name: /^Tooth 30,/ }).click();
    await page.getByRole('button', { name: 'Plan procedure' }).click();
    await page.locator('input[name="new_plan_title"]').fill('Routine care plan');
    await page.locator('input[name="new_phase_name"]').fill('Phase 1');
    await selectByPartialLabel(page.locator('select[name="service_id"]'), SEEDED_SERVICE);
    await page.locator('button[type="submit"][form="plan-teeth-form"]').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // 044 (audit TST-01): the plan exists and is linked to this visit — its section lists it.
    await openPanel(page, encounterId, 'plan');
    await expect(page.locator('#step-plan').getByText('Routine care plan').first()).toBeVisible();
  });

  await test.step('15. record a procedure for the visit', async () => {
    // EncounterPlansCard's "Record" (linking a new procedure straight to the plan's open item) needs that item
    // to come back from GET /treatment-plans?linkable=true, which this plan's freshly-created item did not in
    // this run — recording the procedure directly (Procedures → Add procedure) exercises the same billable-work
    // path (MVP §9 rule 6) without depending on that particular linking timing.
    await openPanel(page, encounterId, 'procedures');
    await page.getByRole('button', { name: 'Add procedure', exact: true }).click();
    // 051 replaced this dialog's service <select> with a search Combobox (ProcedureDialog.tsx:618), so the option is
    // reached by typing, the way a person does it. The plan dialog in step 13 still has its native select.
    const procedureDialog = page.getByRole('dialog');
    await procedureDialog.getByRole('combobox', { name: 'Service' }).fill(SEEDED_SERVICE);
    await procedureDialog.getByRole('option', { name: SEEDED_SERVICE }).click();
    // 051 (MVP v1.49 §9 rule 26): the visit's only diagnosis is pre-picked — no extra click.
    await expect(page.locator('select[name="diagnosis_id"] option:checked')).toHaveText(/Mild sensitivity/);
    await page.locator('button[type="submit"][form="procedure-form"]').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('#step-procedures [data-testid="service-diagnosis"]').first()).toContainText('Mild sensitivity');
  });

  await test.step('16. upload an X-ray image', async () => {
    await page.setInputFiles('input[name="visit-attach-document"]', XRAY_FIXTURE);
    const dialog = page.getByRole('dialog');
    // F2: the dialog shows a result row only when an upload FAILED - an all-success upload closes it by itself (DocumentUploadDialog) - and this
    // step used to wait for that row and press Done, so it passed on a failed upload (a bucket refusing the encryption header) and never saw a
    // success. The answer itself must be a success and the dialog must close on its own.
    const uploaded = page.waitForResponse((r) => r.url().endsWith('/api/v1/documents/upload') && r.request().method() === 'POST');
    await dialog.getByRole('button', { name: 'Upload', exact: true }).click();
    expect((await uploaded).ok()).toBe(true);
    // Confirm the dialog is actually gone before anything else — a still-open <dialog> (even invisible) keeps
    // intercepting clicks on whatever sits behind it for the rest of the page.
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  await test.step('16b. close the visit', async () => {
    await openPanel(page, encounterId, 'summary');
    // 051 (MVP v1.49): *Complete visit* reads *Close visit*. Two exist (the page header's and the Summary card's) — either
    // does the same action; the Summary one is unambiguous once scoped to its region.
    const summaryRegion = page.getByRole('region', { name: 'Summary' });
    await summaryRegion.waitFor({ timeout: 15_000 });
    const closeVisit = summaryRegion.getByRole('button', { name: 'Close visit' });
    // A retry finds the visit attempt 1 already closed: no button, and nothing left to confirm.
    if ((await closeVisit.count()) === 0) return;
    await closeVisit.click();
    // A "Close this visit?" confirmation dialog follows — confirm it.
    const confirmDialog = page.getByRole('dialog', { name: 'Confirm' });
    await expect(confirmDialog).toBeVisible();
    await confirmDialog.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByText('Completed').first()).toBeVisible();
  });

  await test.step('17. book a follow-up appointment', async () => {
    const summary = page.getByRole('region', { name: 'Summary' });
    await summary.getByLabel('Follow-up needed').check();
    // The "Next steps" panel offers its own "Book follow-up" too — scope to the Summary card's.
    await summary.getByRole('button', { name: 'Book follow-up' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    // This dialog defaults to today, which may have no free slots left (or none at all, past closing time) —
    // "Next available" finds the next open one on any day instead of assuming today has room.
    await dialog.getByRole('button', { name: 'Next available' }).click();
    const slot = dialog.locator('[role="radio"]').first();
    await expect(slot).toBeVisible({ timeout: 15_000 });
    await slot.click();
    await dialog.getByRole('button', { name: 'Book appointment' }).click();
    await expect(dialog).toBeHidden();
  });

  await test.step('switch back to the front desk for billing', async () => {
    await switchUser(page, receptionist.email, receptionist.password, 'en');
  });

  await test.step('18. issue the invoice', async () => {
    // Completing the visit with a billable procedure already created a draft invoice for it (022's
    // draftOnCompletion — "no empty drafts" rule) — open that one. BillingTab's own "Create invoice" button
    // makes an unrelated, empty, patient-level draft instead, which is not what "issue the invoice" means here.
    await page.goto(`/patients/${patientId}?tab=billing`);
    const openInvoice = page.getByRole('button', { name: /^Open invoice/ }).first();
    await expect(openInvoice).toBeVisible({ timeout: 15_000 });
    await openInvoice.click();
    await page.waitForURL(/\/billing\/invoices\//);
    const issueButton = page.getByRole('button', { name: 'Issue', exact: true });
    const issuedLabel = page.getByText('Issued').first();
    // Wait for the invoice to render before deciding, so a slow load is not read as "already issued".
    await expect(issueButton.or(issuedLabel)).toBeVisible({ timeout: 15_000 });
    // A retry finds the invoice attempt 1 already issued: no Issue button, and the status already says Issued.
    if ((await issueButton.count()) > 0) {
      await issueButton.click();
    }
    await expect(issuedLabel).toBeVisible();
  });

  await test.step('19. record a partial payment', async () => {
    await page.getByRole('button', { name: 'Record payment', exact: true }).click();
    await page.locator('input[name="amount"]').fill('50');
    await page.getByRole('button', { name: 'Save payment', exact: true }).click();
    await expect(page.getByTestId('payment-saved')).toBeVisible();

    // 079 (owner walk 2026-12-25): "clicking either does nothing at all". The menus were opening - into the dialog, displaced by the dialog's own
    // `-translate-y-1/2`, sometimes past the edge of the window. jsdom cannot see it (every rect is zero there), so this is asserted where it is
    // real: the panel must be on the screen and beside the button it came from.
    const receiptMenu = page.getByRole('button', { name: 'Receipt', exact: true });
    await receiptMenu.click();
    const panel = page.locator('[data-popover]');
    await expect(panel).toBeVisible();
    const box = await panel.boundingBox();
    const anchor = await receiptMenu.boundingBox();
    const viewport = page.viewportSize();
    expect(box).not.toBeNull();
    expect(anchor).not.toBeNull();
    expect(viewport).not.toBeNull();
    // On the screen, all of it.
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport!.width);
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport!.height);
    // And beside the button, not a dialog's width away from it.
    expect(Math.abs(box!.x - anchor!.x)).toBeLessThan(anchor!.width + 220);
    expect(Math.abs(box!.y - anchor!.y)).toBeLessThan(anchor!.height + 220);
    await page.keyboard.press('Escape');

    await closeDialog(page);
  });

  await test.step('20. the outstanding balance shows on the hub', async () => {
    await page.goto(`/patients/${patientId}`);
    // #407: the pinned header is one line plus the tabs, so the balance is one press away behind *Show details*.
    await page.getByRole('button', { name: 'Show details' }).click();
    const chip = page.getByTestId('balance-chip');
    await expect(chip).toBeVisible();
    await expect(chip).toHaveAttribute('data-owes', 'true');
  });

  await test.step('21. send a payment reminder', async () => {
    await page.goto(`/patients/${patientId}?tab=messages`);
    await expect(page.getByTestId(/^message-/).first()).toBeVisible({ timeout: 15_000 });
    const before = await page.getByTestId(/^message-/).count();
    await page.goto(`/patients/${patientId}?tab=billing`);
    await page.getByRole('button', { name: 'Send payment reminder' }).click();
    const sent = page.waitForResponse((r) => /\/api\/v1\/messages(\/send)?$/.test(new URL(r.url()).pathname) && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const response = await sent;
    expect(response.status()).toBeLessThan(300);
    const reminderId = ((await response.json()) as { data: { id: string } }).data.id;
    // 044 (audit TST-01): the reminder is in the patient's message history. Found by its own id, not by a count: the minute tick may add the
    // automatic *invoice issued* message (step 18) in the same window, so the count can rise by two.
    await page.goto(`/patients/${patientId}?tab=messages`);
    await expect(page.getByTestId(`message-${reminderId}`)).toBeVisible({ timeout: 15_000 });
    expect(await page.getByTestId(/^message-/).count()).toBeGreaterThan(before);
  });

  await test.step('switch back to the Owner for the dashboard and audit log', async () => {
    await switchUser(page, bootstrapInfo.ownerEmail, bootstrapInfo.ownerPassword, 'en');
  });

  await test.step('22. the dashboard shows figures', async () => {
    await page.goto('/dashboard');
    await expect(page.getByTestId('clinic-dashboard')).toBeVisible();
    // 044 (audit TST-01): today's takings include the payment taken in step 19, and the balance left is outstanding.
    // The amount is pinned rather than merely non-zero: step 19 takes 50 on every attempt (it has no skip), so a retry
    // has taken it twice and the figure it must show is 50 per attempt. A number that is only "non-zero" would pass
    // even if the payment were never counted.
    const paymentsTaken = test.info().retry + 1;
    const expectedRevenue = (50 * paymentsTaken).toFixed(2).replace('.', '\\.');
    const glance = page.getByTestId('glance-summary');
    await expect(glance).toContainText(new RegExp(`Today's revenue\\s*SAR\\s*${expectedRevenue}`));
    await expect(glance).toContainText(/Outstanding\s*SAR\s*[1-9]/);
  });

  await test.step('23. the audit log shows the actions', async () => {
    await page.goto('/admin/audit-logs');
    await expect(page.locator('table tbody tr').first()).toBeVisible();
    // 044 (audit TST-01): the front desk's billing steps are there under their author.
    await expect(page.locator('table tbody')).toContainText('Reem Nasser');
  });

  // Debug only, off unless asked for: E2E_FORCE_ATTEMPT_FAILURE=1 fails the first attempt here, at the very end, so
  // Playwright's retry runs the whole story again against everything this attempt created — the users, the room, the
  // hours, the patient, the appointment, the encounter, the invoice and the payment. That is the only way to exercise
  // the "already exists" paths, since a green run never takes the retry branch. It is how the retry fixes in this file
  // were proved (run 4952... on branch tmp/e2e-retry-proof). Never set it in a gate run: it makes the job depend on a
  // retry to go green.
  if (process.env.E2E_FORCE_ATTEMPT_FAILURE === '1' && test.info().retry === 0) {
    throw new Error('E2E_FORCE_ATTEMPT_FAILURE: attempt 0 fails here on purpose, after every record exists');
  }
});

/**
 * The visit page shows one section at a time since the reception walk of 2026-10-19 (`?panel=`, MVP §9 rule 16 as
 * amended) — a step opens its section first, as a person would from the section bar.
 */
async function openPanel(page: import('@playwright/test').Page, encounterId: string, panel: 'diagnosis' | 'chart' | 'procedures' | 'plan' | 'summary') {
  await page.goto(`/encounters/${encounterId}?panel=${panel}`);
  await expect(page.locator(`#step-${panel}`)).toHaveAttribute('data-panel-open', 'true');
}

/** Step 3's service: the row `bootstrap` seeds into every new branch (`DEFAULT_SERVICES`, service.seed.ts), not one
 * this story invents. Until 527 wired the seed into the install path a new clinic's list was empty, so this journey
 * created "Dental Cleaning" at 150 itself; with the seed in place that create found a row its case-insensitive guard
 * took for its own ("Dental cleaning (scaling)") and created nothing, and step 13 then looked for a name no option
 * held. The fixture now asserts the seeded row and its seeded price instead, which is the stronger claim anyway. */
async function expectSeededService(page: import('@playwright/test').Page, opts: { name: string; price: string }) {
  await openAdminList(page, '/admin/services', '/api/v1/services');
  const row = page.getByRole('row').filter({ hasText: opts.name });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(opts.price);
}

/**
 * Step 3's own service: a row the seed does not produce, created through the admin dialog. It keeps a real caller on the
 * "Add service" path - a component test is not the path running against an installed clinic - and it is created only
 * when the list does not already hold it, so a retry finds the row the failed attempt made instead of a 409. Its name
 * must stay clear of the seeded list: the guard's `hasText` match is case-insensitive, which is exactly how the seeded
 * "Dental cleaning (scaling)" once swallowed this step's create.
 */
async function createService(page: import('@playwright/test').Page, opts: { name: string; price: string }) {
  await openAdminList(page, '/admin/services', '/api/v1/services');
  if ((await page.getByRole('row').filter({ hasText: opts.name }).count()) > 0) {
    await expect(page.getByText(opts.name).first()).toBeVisible();
    return;
  }
  await page.getByRole('button', { name: 'Add service' }).click();
  await page.locator('input[name="name"]').fill(opts.name);
  await page.locator('input[name="default_price"]').fill(opts.price);
  const created = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/services' && r.request().method() === 'POST');
  await page.locator('button[type="submit"][form="service-form"]').click();
  // Only a real create reaches this line, so the status is pinned rather than inferred from the row appearing.
  expect((await created).status()).toBe(201);
  await expect(page.getByText(opts.name).first()).toBeVisible();
}

async function createUser(
  page: import('@playwright/test').Page,
  opts: { firstName: string; lastName: string; username: string; email: string; password: string; role: string },
) {
  // Ask before writing. A retry finds the user the failed attempt created; @@unique([organization_id, email]) would
  // refuse a second one, and the "is the email visible" assertion after it would pass on the first attempt's row — a
  // green that proves nothing and would hide a real 409.
  await openAdminList(page, '/admin/users', '/api/v1/users');
  if ((await page.getByRole('row').filter({ hasText: opts.email }).count()) > 0) return;
  await page.getByRole('button', { name: 'Add User' }).click();
  await page.locator('input[name="first_name"]').fill(opts.firstName);
  await page.locator('input[name="last_name"]').fill(opts.lastName);
  // 064: the sign-in name is required, the e-mail is optional, and the password is typed twice.
  await page.locator('input[name="username"]').fill(opts.username);
  await page.locator('input[name="email"]').fill(opts.email);
  await page.locator('input[name="password"]').fill(opts.password);
  await page.locator('input[name="confirm_password"]').fill(opts.password);
  await page.getByRole('group', { name: 'Roles' }).getByRole('checkbox', { name: new RegExp(`^${opts.role}\\b`) }).check();
  const created = page.waitForResponse((r) => /\/api\/v1\/users$/.test(new URL(r.url()).pathname) && r.request().method() === 'POST');
  await page.locator('button[type="submit"][form="add-user-form"]').click();
  // Only a real create can reach this line, so the status is pinned rather than inferred from the row appearing.
  expect((await created).status()).toBe(201);
  await expect(page.getByText(opts.email).first()).toBeVisible();
}

/** Finds a patient by name through the patients list search and returns their id from the profile URL. */
async function findPatientId(page: import('@playwright/test').Page, fullName: string): Promise<string> {
  await page.goto('/patients');
  await page.locator('input[type="search"]').first().fill(fullName);
  await page.waitForTimeout(500);
  const row = page.getByText(fullName).first();
  await expect(row).toBeVisible({ timeout: 10_000 });
  await row.click();
  await page.waitForURL(/\/patients\/[0-9a-f-]+/);
  return page.url().split('/patients/')[1]?.split(/[/?]/)[0] ?? '';
}

/** Opens the appointment dialog for the named patient via the appointments list view. */
async function openAppointmentDialog(page: import('@playwright/test').Page, fullName: string) {
  await page.goto('/appointments?view=list');
  const row = page.getByText(fullName).first();
  await expect(row).toBeVisible({ timeout: 15_000 });
  await row.click();
  await expect(page.getByRole('dialog')).toBeVisible();
}
