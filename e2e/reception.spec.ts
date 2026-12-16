// 044 (MVP v1.42 §8 rules 21–22 and 26–27, §12 rule 33; audit 2026-10-25 TST-01): the front desk's day against the real
// built images, in English — the consultation paid before the waiting room (039), a walk-in from the dashboard (037),
// the waiting-room table (041), letting a patient in without payment (039), calling a patient (041) and the waiting-hall
// TV that opens with its own link — never a staff session — and stops when its link is removed (044 TEN-01).
// Runs after the critical path, whose Doctor (Dana Khan) sees these patients.
import { test, expect, closeDialog } from './helpers/fixtures';
import { signIn } from './helpers/sign-in';
import type { Page } from '@playwright/test';

const DOCTOR = 'Dana Khan';

async function registerPatient(page: Page, patient: { first: string; last: string; phone: string }, submit: 'Register Patient' | 'Register and check in') {
  await page.goto('/patients/new');
  await page.locator('input[name="first_name"]').fill(patient.first);
  await page.locator('input[name="last_name"]').fill(patient.last);
  await page.locator('input[name="phone"]').fill(patient.phone);
  await page.locator('input[name="date_of_birth"]').fill('1992-05-04');
  await page.getByRole('radio', { name: 'Female', exact: true }).click();
  await page.getByRole('button', { name: submit, exact: true }).click();
  await page.waitForURL(/\/patients\/[0-9a-f-]{36}/);
}

/** The walk-in dialog's doctor: the only provider is chosen for you; with several, pick ours. */
async function chooseDoctor(dialog: import('@playwright/test').Locator) {
  const select = dialog.locator('select[name="walk_in_provider"]');
  await expect(select.locator('option', { hasText: DOCTOR })).toHaveCount(1);
  const label = (await select.locator('option', { hasText: DOCTOR }).textContent())?.trim() ?? DOCTOR;
  await select.selectOption({ label });
}

/** The payment dialog a check-in opens: the fee (VAT included) is filled in — save it as it is. */
async function payTheFee(page: Page) {
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('input[name="amount"]')).toHaveValue(/^1\d\d(\.\d\d)?$/);
  // The save before this one leaves a success toast in the top layer, over this dialog's footer button. Without this
  // the click retries until it times out and the step fails with the button "visible, enabled and stable" (run
  // 49499579038: 30s, then 12 specs behind this one never ran).
  await dialog.getByRole('button', { name: /^(Issue and save payment|Save payment)$/ }).click();
  await expect(page.getByTestId('payment-saved')).toBeVisible();
  await closeDialog(page);
}

const rowOf = (page: Page, name: string) => page.getByRole('table', { name: 'Waiting room' }).getByRole('row').filter({ hasText: name });

test('the front desk: paid before the waiting room, let in unpaid, called, shown on the hall TV', async ({ page, browser, bootstrapInfo }) => {
  test.setTimeout(300_000);
  // A retry runs this journey against the database the failed attempt left (e2e/README.md). The two patients cannot be
  // "asked for" — there is no delete — and their names are matched again at the waiting room and in the search, so each
  // attempt gets its own pair by name and phone and every later lookup stays unambiguous.
  const attempt = test.info().retry;
  const suffix = attempt === 0 ? '' : ` ${attempt + 1}`;
  const paid = { first: 'Omar', last: `Haddad${suffix}`, phone: `050222334${attempt}` };
  const unpaid = { first: 'Lina', last: `Saleh${suffix}`, phone: `050333445${attempt}` };
  const paidName = `${paid.first} ${paid.last}`;
  const unpaidName = `${unpaid.first} ${unpaid.last}`;
  let hallLink = '';
  let ticket = '';

  await test.step('sign in as the Owner', async () => {
    await signIn(page, bootstrapInfo.ownerEmail, bootstrapInfo.ownerPassword, 'en');
  });

  await test.step('the consultation is paid before the waiting room: a new patient pays 100', async () => {
    await page.goto('/admin/billing');
    await page.locator('input[name="default_new_consultation_fee"]').fill('100');
    const saved = page.waitForResponse((r) => r.url().endsWith('/api/v1/billing-settings') && r.request().method() === 'PUT');
    await page.locator('#billing-settings-form').locator('button[type="submit"]').click();
    expect((await saved).status()).toBe(200);
  });

  await test.step('the branch calls patients on a waiting-hall screen, and a TV gets its own link', async () => {
    await page.goto('/admin/branch');
    const calls = page.getByRole('region', { name: 'Calling patients' }).or(page.getByLabel('Calling patients', { exact: true })).first();
    await calls.waitFor({ timeout: 15_000 });
    const radio = calls.getByRole('radio', { name: 'Table, sound and waiting-hall screen' });
    // A retry finds the mode already chosen: clicking a checked radio fires no PUT, so waiting for one can only time
    // out. Same "already done" shape as the rest of this spec.
    if (!(await radio.isChecked())) {
      const mode = page.waitForResponse((r) => /\/api\/v1\/branches\/[0-9a-f-]{36}$/.test(r.url()) && r.request().method() === 'PUT');
      await radio.click();
      expect((await mode).status()).toBe(200);
    }
    // The screen. Its link exists only for the screen this mount created: the server stores a key hash, not the URL
    // (waiting-display.service.ts:65), so a screen a retry inherits can never produce a usable link. Detect-and-skip
    // therefore cannot work — on a retry the screen is there and the link is not, and adding again succeeds silently
    // because the name is not unique, leaving two "Hall TV" rows for the later step to trip over. Remove every
    // existing screen and create a fresh one: the only shape in which a retry gets a link it can use.
    const removeHallTv = page.getByRole('button', { name: 'Remove Hall TV' });
    // Two screens on purpose. The loop has to clear however many exist, and a loop that has only ever been run against
    // one is indistinguishable from one that clears exactly one: with two present, clicking one and then asserting none
    // remain fails with a screen still there. That is exactly what the body used to do - `toHaveCount(0)` after the
    // first click retried until it threw, so the loop could not reach a second iteration, and every run it did reach
    // had one screen: a `for` around a single click.
    const seedScreen = async () => {
      const before = await removeHallTv.count();
      await page.locator('input[name="hall_screen_name"]').fill('Hall TV');
      await page.getByRole('button', { name: 'Add screen' }).click();
      // Wait for the row, not for the click to return: `add()` clears the name field when the response lands
      // (HallScreens.tsx), so filling again before that wipes the new name and leaves the button disabled and empty.
      // Run 49707537927 failed on exactly that - the second click waited out its 30s against a disabled button.
      await expect(removeHallTv).toHaveCount(before + 1, { timeout: 15_000 });
    };
    await seedScreen();
    await seedScreen();
    // At least two: a retry can arrive with screens of its own, and the point of the step is that more than one is
    // handled. `nth(1)` is the second button, so this passes for two or more and fails for one.
    await expect(removeHallTv.nth(1)).toBeVisible({ timeout: 15_000 });
    for (let attempt = 0; attempt < 6 && (await removeHallTv.count()) > 0; attempt += 1) {
      const before = await removeHallTv.count();
      await removeHallTv.first().click();
      // One click removes one screen: wait for the list to shrink by exactly that, never for it to be empty.
      await expect(removeHallTv).toHaveCount(before - 1, { timeout: 15_000 });
    }
    // Empty whatever it was given, before the fresh screen below: its link is the only one this mount can produce.
    await expect(removeHallTv).toHaveCount(0, { timeout: 15_000 });
    await page.locator('input[name="hall_screen_name"]').fill('Hall TV');
    await page.getByRole('button', { name: 'Add screen' }).click();
    const link = page.getByLabel('Link for Hall TV');
    await expect(link).toBeVisible({ timeout: 15_000 });
    hallLink = await link.inputValue();
    expect(hallLink).toMatch(/\/waiting-display#key=/);
  });

  await test.step('Register and check in: the fee is taken before the waiting room', async () => {
    await registerPatient(page, paid, 'Register and check in');
    const dialog = page.getByRole('dialog', { name: 'Walk-in check-in' });
    await expect(dialog).toBeVisible();
    await chooseDoctor(dialog);
    await expect(dialog.getByTestId('walk-in-fee')).toContainText('100');
    // Billing settings make the payment part of the check-in — the box is ticked and locked.
    await expect(dialog.getByLabel('Take the consultation fee now')).toBeChecked();
    await expect(dialog.getByLabel('Take the consultation fee now')).toBeDisabled();
    await dialog.getByRole('button', { name: 'Check in', exact: true }).click();
    await payTheFee(page);
  });

  await test.step('a walk-in from the waiting room, sent to the desk unpaid', async () => {
    await registerPatient(page, unpaid, 'Register Patient');
    await page.goto('/dashboard');
    await page.getByRole('button', { name: 'Walk-in', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Walk-in check-in' });
    await dialog.getByLabel('Search patient').fill(unpaidName);
    await dialog.getByLabel('Search patient').press('Enter');
    await dialog.getByRole('option', { name: unpaidName }).click();
    await chooseDoctor(dialog);
    await dialog.getByRole('button', { name: 'Check in', exact: true }).click();
    // The payment opens; the patient walks away from the desk without paying — they wait there.
    await expect(page.getByRole('dialog').locator('input[name="amount"]')).toBeVisible();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  await test.step('the waiting-room table: the paid patient waits, the other is at the desk', async () => {
    await page.goto('/dashboard');
    const table = page.getByRole('table', { name: 'Waiting room' });
    await expect(table).toBeVisible();
    await expect(rowOf(page, paidName).getByRole('button', { name: 'Call patient' })).toBeVisible();
    const atDesk = rowOf(page, unpaidName);
    await expect(atDesk.getByRole('button', { name: 'Take payment' })).toBeVisible();
    await expect(atDesk.getByRole('button', { name: 'Call patient' })).toHaveCount(0);
  });

  await test.step('let the unpaid patient in, with a reason', async () => {
    const atDesk = rowOf(page, unpaidName);
    await atDesk.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Let in without payment' }).or(page.getByRole('button', { name: 'Let in without payment' })).first().click();
    const dialog = page.getByRole('dialog', { name: 'Let in without payment' });
    await dialog.getByLabel(/Reason/).fill('Card machine down');
    await dialog.getByRole('button', { name: 'Let in', exact: true }).click();
    await expect(page.getByText(`${unpaidName} is let in without payment`)).toBeVisible();
    await expect(rowOf(page, unpaidName).getByRole('button', { name: 'Call patient' })).toBeVisible();
  });

  await test.step('call the paid patient', async () => {
    const row = rowOf(page, paidName);
    ticket = (await row.getByRole('cell').first().locator('span').first().innerText()).trim();
    expect(ticket).toMatch(/\d/);
    await row.getByRole('button', { name: 'Call patient' }).click();
    await expect(page.getByText(`${paidName} called`)).toBeVisible();
    await expect(rowOf(page, paidName)).toContainText(/Called \d/);
  });

  await test.step('the hall TV opens with its link alone and shows the call — ticket and doctor, never the name', async () => {
    const tv = await (await browser.newContext()).newPage();
    await tv.goto(hallLink);
    // The key leaves the address at once, and nothing of a staff session is asked for.
    await expect(tv).toHaveURL(/\/waiting-display$/);
    await expect(tv.locator('input[name="password"]')).toHaveCount(0);
    const start = tv.getByRole('button', { name: 'Start' });
    if (await start.isVisible().catch(() => false)) await start.click();
    const latest = tv.getByTestId('latest-call');
    await expect(latest).toContainText(ticket, { timeout: 20_000 });
    await expect(latest).toContainText(DOCTOR);
    await expect(tv.locator('body')).not.toContainText(paid.last);
    // The same link opens nothing else: the API answers 401 to a patient list with the screen's key.
    const key = decodeURIComponent(hallLink.split('#key=')[1] ?? '');
    const refused = await tv.request.get(new URL('/api/v1/patients', hallLink).toString(), { headers: { Authorization: `Display ${key}` } });
    expect(refused.status()).toBe(401);

    await test.step('removing the screen stops that TV', async () => {
      await page.goto('/admin/branch');
      await page.getByRole('button', { name: 'Remove Hall TV' }).click();
      await expect(page.getByText('“Hall TV” removed', { exact: false })).toBeVisible();
      await expect(tv.getByText("This screen's link was removed.")).toBeVisible({ timeout: 30_000 });
    });
    await tv.context().close();
  });
});
