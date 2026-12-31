// T139: the clinic's own control screen, rendered and driven in the lane that has a real client.
//
// A screen that has never been looked at is a screen nobody knows works, and this machine has no client dependencies to look with. So the cases live
// here, where the stack is real: they sign in as the Owner, open the page, photograph the list in both states, and switch modules off and back on
// through the same toggle an Owner presses.
//
// The screenshots are written into the test's own output directory, which the lane uploads - they are the evidence, not decoration.
import type { Locator } from '@playwright/test';
import { test, expect } from './helpers/fixtures';
import { signIn } from './helpers/sign-in';

/** Presses the switch the way a person presses it: the visible control is the label around the `sr-only` checkbox. */
const press = async (row: Locator) => {
  const box = row.getByRole('checkbox');
  await box.locator('xpath=..').click();
};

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
    await expect(toggle).toBeChecked();
    await toggle.locator('xpath=..').click();
    await expect(toggle).not.toBeChecked();
    await expect(reports).toContainText('Off');
    await page.screenshot({ path: testInfo.outputPath('control-screen-module-off.png'), fullPage: true });

    // Back on, so the lane leaves the clinic exactly as it found it.
    await toggle.locator('xpath=..').click();
    await expect(toggle).toBeChecked();
    await expect(reports).toContainText('On');
  });

  test('a tool module switched off leaves the menu and its address answers with a sentence', async ({ page, bootstrapInfo }, testInfo) => {
    await signIn(page, bootstrapInfo.ownerEmail, bootstrapInfo.ownerPassword, 'en');
    await page.goto('/admin/modules');

    // `core.segmentation` is a tool module: switching it off takes its page away rather than making it read-only.
    const segments = page.getByRole('row').filter({ hasText: 'Segments and campaigns' }).first();
    await expect(segments).toBeVisible();
    await expect(segments).toContainText('On');
    // The marketing entry lives in the sidebar's second tier, which is collapsed until it is asked for - so it is opened here, and it stays open across
    // the switch, because the sidebar is not remounted when the session is re-read.
    await page.getByTestId('nav-more').click();
    const link = page.getByRole('link', { name: 'Segments', exact: true });
    await expect(link.first()).toBeVisible();

    await press(segments);
    await expect(segments).toContainText('Off');
    // No reload between the switch and this: the session is re-read when the switch lands, so the menu follows it on the same page. This is the
    // assertion that would have caught the switch never reaching the session.
    await expect(page.getByRole('link', { name: 'Segments', exact: true })).toHaveCount(0);

    // Typed, not followed: the route answers with one sentence rather than a page of refused requests.
    await page.goto('/marketing/segments');
    await expect(page.getByRole('heading', { name: 'Your clinic does not run this' })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('control-screen-refusal.png'), fullPage: true });

    // Back on, so the lane leaves the clinic as it found it.
    await page.goto('/admin/modules');
    const again = page.getByRole('row').filter({ hasText: 'Segments and campaigns' }).first();
    await press(again);
    await expect(again).toContainText('On');
  });

  test('a records module switched off stays readable and refuses its writes', async ({ page, bootstrapInfo }, testInfo) => {
    await signIn(page, bootstrapInfo.ownerEmail, bootstrapInfo.ownerPassword, 'en');
    await page.goto('/admin/modules');

    // `core.inventory` is a records module: off means read-only, not gone (P33) - the screen's own subtitle says the records it holds stay readable.
    const inventory = page.getByRole('row').filter({ hasText: 'Inventory' }).first();
    await expect(inventory).toBeVisible();
    await press(inventory);
    await expect(inventory).toContainText('Off');

    await page.goto('/billing/accounting/inventory');
    await expect(page.getByRole('heading', { name: 'Your clinic does not run this' })).toHaveCount(0);
    await expect(page.getByRole('heading').first()).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('control-screen-records-read-only.png'), fullPage: true });

    // The page is open; the write is what is refused, by the server, with the code the client already switches on.
    const refused = await page.request.post('/api/v1/catalog/items', { data: { name: 'lane probe' } });
    expect(refused.status()).toBe(403);
    expect((await refused.json()).code).toBe('module_not_entitled');

    // Back on, so the lane leaves the clinic as it found it.
    await page.goto('/admin/modules');
    const again = page.getByRole('row').filter({ hasText: 'Inventory' }).first();
    await press(again);
    await expect(again).toContainText('On');
  });
});
