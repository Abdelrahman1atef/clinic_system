import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

/**
 * T029 (079 WP-06): how the shell is wired to the repair, held still.
 *
 * The repair itself is `installer/repair-address.ps1`, and its decision is held by `test-join-host.ps1` on the Windows lanes. What is held here is the
 * wiring that no PowerShell lane can see: that the script is in the installation at all, that the shell asks what the repair would do before it asks
 * Windows for permission, and that the address the shell then uses is the one the repair wrote rather than the one it assumed.
 *
 * Read as source, because none of this runs on a Linux runner: `main.js` needs Electron, and the script needs Windows.
 */
// `fileURLToPath`, not `.pathname`: on Windows the pathname is `/D:/a/...` and joining it back onto a drive letter produces `D:\D:\a\...`,
// which is how this file failed the Windows native job while passing on Linux.
const here = path.dirname(fileURLToPath(import.meta.url));
const read = (file) => fs.readFileSync(path.join(here, '..', file), 'utf8');
const main = read('src/main.js');
const manifest = JSON.parse(read('package.json'));
const page = read('ui/index.html');

test('the repair script is staged in the installation, where the shell looks for it', () => {
  const staged = (manifest.build.extraResources ?? []).find((entry) => entry.to === 'repair-address.ps1');
  assert.ok(staged, 'the manifest has no entry for repair-address.ps1, so a packaged install would have no repair');
  assert.equal(staged.from, 'installer/repair-address.ps1');
  // And the file it names is there: an entry for a path that does not exist builds an install that fails at the moment somebody needs it.
  assert.ok(fs.existsSync(path.join(here, '..', staged.from)), `${staged.from} is not in the tree`);
  // The name the shell asks for is the name the manifest stages.
  assert.match(read('src/address-repair.js'), /const SCRIPT = 'repair-address\.ps1';/);
});

test('the shell asks what the repair would do before it asks Windows for permission', () => {
  const check = main.indexOf('check: true');
  const guard = main.indexOf("if (check.outcome !== 'would')");
  const elevated = main.indexOf('const done = await addressRepair.repair({ scriptPath, dataRoot, run: runFile });');
  assert.ok(check > 0, 'the shell never runs the check');
  assert.ok(guard > 0, 'the shell has no guard between the check and the elevated run');
  assert.ok(elevated > 0, 'the shell never runs the repair');
  // The order is the point: a clinic whose host is switched off must not raise a permission prompt on every workstation that notices.
  assert.ok(check < guard && guard < elevated, 'the elevated run is reachable without the check having said there is something to repair');
  // And there is exactly one elevated call, so no other path can reach the write without the check in front of it.
  assert.equal(main.split('addressRepair.repair(').length - 1, 2, 'main.js runs the repair somewhere other than the check-then-repair pair');
});

test('after a repair the shell re-reads the address it wrote instead of assuming it', () => {
  const branch = main.slice(main.indexOf("if (repair !== null && repair.outcome === 'repaired')"));
  const body = branch.slice(0, branch.indexOf('const listed = await ca.storeListing();'));
  assert.match(body, /resolveClinicAddress\(\)/, 'the shell carries on with the address it had before the repair');
  // The read is what proves the write: a record the shell cannot read is reported as the problem it is, not as a clinic that will not open.
  assert.match(body, /served = await ca\.fetchRoot\(clinicAddress\)/);
});

test('the page says what the repair did, and does not leave for the clinic before it is read', () => {
  assert.match(page, /report\.repair/, 'the page ignores what the repair did');
  assert.match(page, /repair\.firstTime/, 'the page shows the line every time, or never');
  const autoOpen = page.slice(page.indexOf('if (report.state === \'trusted\' && !autoOpened'));
  assert.match(autoOpen.slice(0, 200), /repair && repair\.firstTime === true/, 'the page leaves for the clinic before the line about the repair can be read');
});

test('the notice is marked after the page has drawn it, not when the repair ran', () => {
  const start = main.indexOf('async function repairTheAddress()');
  const body = main.slice(start, main.indexOf('/** What the certificate page shows'));
  assert.match(body, /noticeShown\(/, 'the shell does not ask whether the line has been shown');
  assert.doesNotMatch(body, /markNotice\(/, 'the marker is written when the repair runs, so a page that fails to render loses the line');
  // And the confirmation the page makes is what writes it.
  assert.match(main, /ipcMain\.handle\('shell:repair-notice-shown'/, 'nothing writes the marker after the page drew the line');
  assert.match(read('src/preload.js'), /repairNoticeShown: \(\) => ipcRenderer\.invoke\('shell:repair-notice-shown'\)/);
  const shown = page.slice(page.indexOf("el('repair').hidden = false;\n          // Only now"));
  assert.ok(shown.length > 0, 'the page never confirms it drew the line');
  assert.ok(shown.indexOf('repairNoticeShown') > 0, 'the page confirms before the line is on screen');
});

test('a record that names the clinic by address is reported as a re-join, not as nothing to repair', () => {
  assert.match(main, /if \(check\.outcome === 'cannot'\)/, 'the shell folds an unrepairable record into "nothing to repair"');
  assert.match(main, /return \{ outcome: 'cannot', firstTime: false, from: null, to: null \};/);
  assert.match(page, /repair\.outcome === 'cannot'/, 'the page says nothing when the machine needs a re-join');
  assert.match(page, /join the clinic by name|joins an existing clinic/);
});

test('a repair that did not happen is not reported as one', () => {
  // `null` is the ordinary answer, and it is what the page is given for a machine that is not Windows, a clinic that has not moved, and a refusal.
  assert.match(main, /async function repairTheAddress\(\) \{\n  if \(process\.platform !== 'win32'\) return null;/);
  assert.match(main, /if \(done\.outcome !== 'repaired'\) return \{ outcome: done\.outcome, firstTime: false, from: null, to: null \};/);
});
