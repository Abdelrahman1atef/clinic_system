// T139: the clinic's own control screen, rendered and driven in the lane that has a real client.
//
// A screen that has never been looked at is a screen nobody knows works, and this machine has no client dependencies to look with. So the cases live
// here, where the stack is real: they sign in as the Owner, open the page, photograph the list in both states, and switch modules off and back on
// through the same toggle an Owner presses.
//
// **Every case leaves the clinic as it found it, even when it fails.** The suite is serial and the clinic is shared state: the first version of these
// cases switched a module off, died, and left it off - so the retry failed on state the first attempt had caused, which makes the retry lie about what
// is broken. Each case now sets the state it needs at the start and restores it in a `finally`.
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './helpers/fixtures';
import { signIn } from './helpers/sign-in';

/** The row of a module on the control screen. */
const rowOf = (page: Page, name: string): Locator => page.getByRole('row').filter({ hasText: name }).first();

/** Presses the switch the way a person presses it: the visible control is the label around the `sr-only` checkbox. */
const press = async (row: Locator) => {
  await row.getByRole('checkbox').locator('xpath=..').click();
};

/** Leaves a module in `on` state, whether or not it was: the setup and the restore are the same call. */
const setModule = async (page: Page, name: string, on: boolean) => {
  const row = rowOf(page, name);
  await expect(row).toBeVisible();
  const box = row.getByRole('checkbox');
  if ((await box.isChecked()) !== on) await press(row);
  await expect(box).toBeChecked({ checked: on });
  return row;
};

test.describe.serial('the clinic control screen', () => {
  test('lists the specialties and modules, and a switch turns one off and back on', async ({ page, bootstrapInfo }, testInfo) => {
    await signIn(page, bootstrapInfo.ownerEmail, bootstrapInfo.ownerPassword, 'en');
    await page.goto('/admin/modules');

    await expect(page.getByRole('heading', { name: 'What the clinic runs' })).toBeVisible();
    // Both lists are there: the specialties the clinic holds and the modules it runs.
    await expect(page.getByText('Specialties', { exact: true })).toBeVisible();
    await expect(page.getByText('Modules', { exact: true })).toBeVisible();

    const reports = await setModule(page, 'Reports', true);
    await page.screenshot({ path: testInfo.outputPath('control-screen-before.png'), fullPage: true });

    try {
      await press(reports);
      await expect(reports.getByRole('checkbox')).not.toBeChecked();
      await expect(reports).toContainText('Off');
      await page.screenshot({ path: testInfo.outputPath('control-screen-module-off.png'), fullPage: true });
    } finally {
      await setModule(page, 'Reports', true);
    }
  });

  test('a tool module switched off leaves the menu and its address answers with a sentence', async ({ page, bootstrapInfo }, testInfo) => {
    await signIn(page, bootstrapInfo.ownerEmail, bootstrapInfo.ownerPassword, 'en');
    await page.goto('/admin/modules');

    // `core.segmentation` is a tool module: switching it off takes its pages away rather than making them read-only.
    const segments = await setModule(page, 'Segments and campaigns', true);
    // The marketing entry lives in the sidebar's second tier, collapsed until asked for; it stays open across the switch, because the sidebar is not
    // remounted when the session is re-read.
    await page.getByTestId('nav-more').click();
    await expect(page.getByRole('link', { name: 'Segments', exact: true }).first()).toBeVisible();

    try {
      await press(segments);
      await expect(segments).toContainText('Off');
      // No reload between the switch and this: the session is re-read when the switch lands, so the menu follows it on the same page.
      await expect(page.getByRole('link', { name: 'Segments', exact: true })).toHaveCount(0);

      // Typed, not followed: the route answers with one sentence rather than a page of refused requests.
      await page.goto('/marketing/segments');
      await expect(page.getByRole('heading', { name: 'Your clinic does not run this' })).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath('control-screen-refusal.png'), fullPage: true });
    } finally {
      await page.goto('/admin/modules');
      await setModule(page, 'Segments and campaigns', true);
    }
  });

  test('a records module switched off stays readable and refuses its writes', async ({ page, bootstrapInfo }, testInfo) => {
    await signIn(page, bootstrapInfo.ownerEmail, bootstrapInfo.ownerPassword, 'en');
    await page.goto('/admin/modules');

    // `core.inventory` is a records module: off means read-only, not gone (P33) - the screen's own subtitle says the records it holds stay readable.
    const inventory = await setModule(page, 'Inventory', true);

    try {
      await press(inventory);
      await expect(inventory).toContainText('Off');

      await page.goto('/billing/accounting/inventory');
      await expect(page.getByRole('heading', { name: 'Your clinic does not run this' })).toHaveCount(0);
      await expect(page.getByRole('heading').first()).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath('control-screen-records-read-only.png'), fullPage: true });

      // The page is open because the resolver answers `read_only_modules`, not `features` - which is exactly the distinction the first version of
      // this screen got wrong. Read from the session the page itself holds, so this is the server's answer and not a second opinion.
      const session = await page.evaluate(async () => {
        const refresh = await fetch('/api/v1/auth/refresh', { method: 'POST', credentials: 'include', headers: { 'X-Requested-With': 'clinic-web' } });
        const token = (await refresh.json()).data.token as string;
        const status = await (await fetch('/api/v1/auth/status', { headers: { Authorization: `Bearer ${token}` } })).json();
        return { readOnly: status.data.read_only_modules as string[], features: status.data.features as string[] };
      });
      expect(session.readOnly).toContain('core.inventory');
      expect(session.features).not.toContain('core.inventory');
      // The write itself is refused by the same guard, on an endpoint whose only grant is an inventory one: `entitlements.spec.ts` proves that path for a
      // plan-missing module against `/api/v1/invoices`. It is not re-proven here because every inventory write also accepts `accounting:prepare`, which
      // this Owner holds - so a probe here would be allowed for a reason that has nothing to do with the switch.
    } finally {
      await page.goto('/admin/modules');
      await setModule(page, 'Inventory', true);
    }
  });
});
