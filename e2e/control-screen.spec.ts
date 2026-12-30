// T139: the clinic's own control screen, rendered and driven in the lane that has a real client.
//
// A screen that has never been looked at is a screen nobody knows works, and this machine has no client dependencies to look with. So the case lives
// here, where the stack is real: it signs in as the Owner, opens the page, photographs the list in both states, and switches a module off and back on
// through the same toggle an Owner would press.
//
// The screenshots are written into the test's own output directory, which the lane uploads - they are the evidence, not decoration: the list in both
// states, and what the page looks like when a module is off.
import { test, expect } from './helpers/fixtures';
import { signIn } from './helpers/sign-in';

test.describe.serial('the clinic control screen', () => {
  test('lists the specialties and modules, and a switch turns one off and back on', async ({ page, bootstrapInfo }, testInfo) => {
    await signIn(page, bootstrapInfo.ownerEmail, bootstrapInfo.ownerPassword, 'en');
    await page.goto('/admin/modules');

    await expect(page.getByRole('heading', { name: 'What the clinic runs' })).toBeVisible();
    // Both lists are there: the specialties the clinic holds and the modules it runs.
    await expect(page.getByText('Specialties', { exact: true })).toBeVisible();
    await expect(page.getByText('Modules', { exact: true })).toBeVisible();

    const reports = page.getByRole('row').filter({ hasText: 'Reports' }).first();
    await expect(reports).toBeVisible();
    await expect(reports).toContainText('On');
    await page.screenshot({ path: testInfo.outputPath('control-screen-before.png'), fullPage: true });

    // Pressed the way an Owner presses it: the switch is a native checkbox with a visible thumb, and the checkbox itself is `sr-only`, so
    // `uncheck()` waits forever for a hidden input to become clickable. The visible control is the label around it - that is the thing a person
    // presses - and the checkbox state is still asserted directly, so this drives the real switch rather than a stand-in.
    const toggle = reports.getByRole('checkbox');
    await expect(toggle).toBeChecked();
    await toggle.locator('xpath=..').click();
    await expect(toggle).not.toBeChecked();
    await expect(reports).toContainText('Off');
    await page.screenshot({ path: testInfo.outputPath('control-screen-module-off.png'), fullPage: true });

    // Back on, so the lane leaves the clinic exactly as it found it - a test that changes a clinic's capabilities and walks away is a test that
    // breaks the next one.
    await toggle.locator('xpath=..').click();
    await expect(toggle).toBeChecked();
    await expect(reports).toContainText('On');
  });

  test('a switched-off module refuses its address with a sentence, not a broken screen', async ({ page, bootstrapInfo }, testInfo) => {
    await signIn(page, bootstrapInfo.ownerEmail, bootstrapInfo.ownerPassword, 'en');

    // Off, from the Owner's own screen.
    await page.goto('/admin/modules');
    const inventory = page.getByRole('row').filter({ hasText: 'Inventory' }).first();
    await expect(inventory).toBeVisible();
    const toggle = inventory.getByRole('checkbox');
    await expect(toggle).toBeChecked();
    await toggle.locator('xpath=..').click();
    await expect(toggle).not.toBeChecked();
    await expect(inventory).toContainText('Off');

    // Typed, not followed: the route answers with one sentence rather than a page of refused requests.
    await page.goto('/billing/accounting/inventory');
    await expect(page.getByRole('heading', { name: 'Your clinic does not run this' })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('control-screen-refusal.png'), fullPage: true });

    // Back on, so the lane leaves the clinic as it found it.
    await page.goto('/admin/modules');
    const again = page.getByRole('row').filter({ hasText: 'Inventory' }).first();
    const againToggle = again.getByRole('checkbox');
    await againToggle.locator('xpath=..').click();
    await expect(againToggle).toBeChecked();
    await expect(again).toContainText('On');
  });
});
