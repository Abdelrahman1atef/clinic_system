import { _electron as electron, expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

/**
 * T021 (079 WP-27): the shell's half of the right-click menu, and the four editing keys that went missing with the menu bar.
 *
 * The menu itself is drawn in the page now (owner 2026-12-22) and is tested where it lives, in the client's `DesktopContextMenu` cases. What only this
 * test can prove is the half the shell owns, and it is the half that cannot be guessed from a screenshot:
 *
 * 1. **The shell hands the page what only the shell can see** - the text of the table cell and of its row under the cursor, and whether the page
 *    answered the right click itself. A menu drawn from a wrong report copies the wrong value, and nothing about the menu's appearance would say so.
 * 2. **A component that answered the right click is reported as answered**, so the page draws nothing over it. The clinic's dental chart suppresses
 *    right click on purpose.
 * 3. **The window performs the commands the page cannot** - cut, copy, paste on the focused field, and text written to the clipboard - and the
 *    clipboard is what proves it. A command that only closes a menu leaves the clipboard empty.
 * 4. **Ctrl+A, C, X and V work in a field.** They stopped when `Menu.setApplicationMenu(null)` removed the accelerators with the menu bar.
 */
const root = path.resolve(import.meta.dirname, '..');

/** Compile an address in, the way a build does - the app reads no other source for it. */
function compile(address) {
  execFileSync(process.execPath, [path.join(root, 'scripts', 'embed-address.mjs')], {
    env: { ...process.env, CLINIC_ADDRESS: address },
    stdio: 'pipe',
  });
}

/** The clinic's page in miniature: a table to copy out of, a field to type in, and a chart that answers right click itself. */
const FIXTURE = `
  <table id="fixture-table"><tbody>
    <tr><td id="cell-a">A-102</td><td>Nadia Fathy</td><td>120.00</td></tr>
    <tr><td>A-103</td><td>Omar Sabry</td><td>75.50</td></tr>
  </tbody></table>
  <input id="fixture-name" value="Nadia Fathy">
  <div id="fixture-chart" style="width:220px;height:90px;background:#e8eef5">chart</div>
`;

async function launch() {
  const app = await electron.launch({ args: [path.join(root, 'src', 'main.js')], env: { ...process.env, BROWSER: '/bin/true' } });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');

  // Appended to the page the shell already has, not loaded as a new one: `document.open()` would drop the listeners the preload installed, and those
  // listeners are what is being tested.
  await page.evaluate((html) => {
    const host = document.createElement('div');
    host.id = 'fixture';
    host.innerHTML = html;
    document.body.appendChild(host);
    document.getElementById('fixture-chart').addEventListener('contextmenu', (event) => event.preventDefault());
    // What the page's menu does with the report: keep it, so the test can read it.
    window.__reports = [];
    window.shellMenu.onContextMenu((report) => window.__reports.push(report));
  }, FIXTURE);

  // An empty clipboard at the start of every case, so "it copied something" cannot be satisfied by what an earlier case left behind.
  await app.evaluate(({ clipboard }) => clipboard.writeText(''));

  return { app, page };
}

/** The reports the page received, oldest first. */
const reports = (page) => page.evaluate(() => window.__reports);

test('a right click over a table cell reports the cell and its row, as tabs a spreadsheet reads as columns', async () => {
  compile('https://clinic.local');
  const { app, page } = await launch();

  await page.locator('#cell-a').click({ button: 'right' });
  await expect.poll(async () => (await reports(page)).length).toBe(1);

  const [report] = await reports(page);
  expect(report.cell).toBe('A-102');
  expect(report.row).toBe('A-102\tNadia Fathy\t120.00');
  expect(report.prevented).toBe(false);
  expect(report.editable).toBe(false);
  expect(typeof report.x).toBe('number');

  await app.close();
});

test('a component that answers right click itself is reported as answered, so the page draws nothing over it', async () => {
  compile('https://clinic.local');
  const { app, page } = await launch();

  await page.locator('#fixture-chart').click({ button: 'right' });
  await expect.poll(async () => (await reports(page)).length).toBe(1);
  expect((await reports(page))[0].prevented).toBe(true);

  // And a plain cell beside it is not reported as answered, so the case cannot pass by everything being reported that way.
  await page.locator('#cell-a').click({ button: 'right' });
  await expect.poll(async () => (await reports(page)).length).toBe(2);
  expect((await reports(page))[1].prevented).toBe(false);

  await app.close();
});

test('the window puts a table cell on the clipboard when the page asks it to', async () => {
  compile('https://clinic.local');
  const { app, page } = await launch();

  await page.evaluate(() => window.shellMenu.copyText('A-102\tNadia Fathy\t120.00'));
  // The clipboard, not the menu: this is the assertion that cannot be satisfied by a menu that merely closes.
  await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe('A-102\tNadia Fathy\t120.00');

  await app.close();
});

test('Ctrl+A, Ctrl+C, Ctrl+X and Ctrl+V work in a field', async () => {
  compile('https://clinic.local');
  const { app, page } = await launch();
  const field = page.locator('#fixture-name');
  const clipboard = () => app.evaluate(({ clipboard: board }) => board.readText());

  await field.click();
  // The shell learns that a field has focus from the page, and that message crosses a process boundary: the keys below are pressed by a person who
  // has already been typing, so the wait is the same order of time a keystroke takes.
  await page.waitForTimeout(300);

  // Select all, then copy: the whole value, not the word under the caret.
  await page.keyboard.press('Control+a');
  expect(await field.evaluate((element) => [element.selectionStart, element.selectionEnd])).toEqual([0, 'Nadia Fathy'.length]);
  await page.keyboard.press('Control+c');
  await expect.poll(clipboard).toBe('Nadia Fathy');

  // Cut: the clipboard gets it and the field gives it up.
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+x');
  await expect.poll(clipboard).toBe('Nadia Fathy');
  expect(await field.inputValue()).toBe('');

  // Paste it back, and the letters themselves are not typed into the field on the way: a handler that copies but does not stop the keystroke writes
  // a "c" as well.
  await page.keyboard.press('Control+v');
  expect(await field.inputValue()).toBe('Nadia Fathy');

  await app.close();
});
