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

    const toggle = reports.getByRole('checkbox');
    await toggle.uncheck();
    await expect(reports).toContainText('Off');
    await page.screenshot({ path: testInfo.outputPath('control-screen-module-off.png'), fullPage: true });

    // Back on, so the lane leaves the clinic exactly as it found it - a test that changes a clinic's capabilities and walks away is a test that
    // breaks the next one.
    await toggle.check();
    await expect(reports).toContainText('On');
  });
});
