import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

/**
 * T029 (079 WP-06), #1244: the machine that cannot read which clinic it belongs to.
 *
 * The defect these cases are for: `main.js` destructured `ADDRESS` while Electron was loading it, so a record this machine could not open threw
 * inside the app's own start-up and the person at the desk got an "Uncaught Exception" box with a stack trace and no window. The record is a file
 * on a clinic's machine, written by an installer, and a state it can reach - so the shell asks for an answer it can show, and the answer is a page.
 *
 * What these cannot prove, said out loud: that Electron shows that page on a Windows machine whose ACL is the one the join writes. That is the
 * Windows lane's (`desktop/windows/`, and `installer/test-join-workstation.ps1`), and the window test in `tests/window.spec.mjs` proves the page is
 * what the app opens when the file cannot be read at all.
 */
const root = path.resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
const address = require('../src/address.js');
const { RECORD_FILE } = address;

/**
 * Run `body` with `%ProgramData%` pointed at a directory of this test's own, so the resolution the shell does is the one under test rather than
 * whatever this machine happens to have installed.
 */
function withProgramData(prepare, body) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-address-problem-'));
  const previous = process.env.ProgramData;
  try {
    const directory = path.join(work, 'KelanCare');
    fs.mkdirSync(directory, { recursive: true });
    prepare(directory);
    process.env.ProgramData = work;
    return body();
  } finally {
    if (previous === undefined) delete process.env.ProgramData;
    else process.env.ProgramData = previous;
    fs.rmSync(work, { recursive: true, force: true });
  }
}

test('a record that exists and cannot be read is an answer, not an exception', () => {
  const answer = withProgramData(
    (directory) => {
      // A directory where the record must be: every platform refuses to read it as a file, and no account on the machine can change that - the same
      // "it is there and it cannot be read" the join's ACL produced, without needing a Windows ACL to say it.
      fs.mkdirSync(path.join(directory, RECORD_FILE));
    },
    () => address.resolveAddressOrProblem({ compiled: 'https://built.clinic.local' }),
  );
  assert.equal(answer.ok, false);
  assert.equal(answer.address, null);
  assert.equal(answer.problem.code, 'record-unreadable');
  assert.match(answer.problem.message, /could not be read/);
  assert.match(answer.problem.message, new RegExp(RECORD_FILE.replace('.', '\\.')));
  // And it did not quietly open the address this build compiled in: a record that is there and unreadable is a refusal, not a fallback.
  assert.equal(answer.problem.detail.file.includes(RECORD_FILE), true);
});

test('each refusal says which one it is, so the page can say it too', () => {
  const cases = [
    ['not json at all', 'record-not-json'],
    [JSON.stringify({ address: 'http://clinic.local' }), 'record-refused'],
    [JSON.stringify({}), 'record-refused'],
  ];
  for (const [body, code] of cases) {
    const answer = withProgramData(
      (directory) => fs.writeFileSync(path.join(directory, RECORD_FILE), body),
      () => address.resolveAddressOrProblem({ compiled: 'https://built.clinic.local' }),
    );
    assert.equal(answer.ok, false, `${code}: it answered ok`);
    assert.equal(answer.problem.code, code);
  }
});

test('no record and no compiled address is the third answer, and it names the machine', () => {
  const answer = withProgramData(
    () => {},
    () => address.resolveAddressOrProblem({ compiled: '' }),
  );
  assert.equal(answer.ok, false);
  assert.equal(answer.problem.code, 'no-address');
  assert.match(answer.problem.message, /has no clinic address/);
});

test('a record that can be read is the address the shell opens', () => {
  const answer = withProgramData(
    (directory) => fs.writeFileSync(path.join(directory, RECORD_FILE), JSON.stringify({ address: 'https://host.clinic.local' })),
    () => address.resolveAddressOrProblem({ compiled: 'https://built.clinic.local' }),
  );
  assert.deepEqual(answer, { ok: true, address: 'https://host.clinic.local', problem: null });
});

test('the thrown errors are still thrown, because the log and the old callers quote them', () => {
  // `resolveAddress` and the `ADDRESS` getter keep their contract: the change is that the shell asks for the answer above instead of calling these
  // where a throw ends the process.
  assert.throws(() => address.resolveAddress({ recorded: null, compiled: '' }), /has no clinic address/);
  assert.throws(() => address.resolveAddress({ recorded: null, compiled: '' }), (error) => error.code === 'no-address');
});

test('the page says it in Arabic and in English, and its one button is the shell\'s', () => {
  const html = fs.readFileSync(path.join(root, 'ui', 'address-problem.html'), 'utf8');
  // Both languages, because the person at the desk may read either and the English is the support layer rather than the only place a fact appears.
  assert.match(html, /لم يستطع قراءة العيادة التي ينتمي إليها/);
  assert.match(html, /could not read which clinic it belongs to/);
  assert.match(html, /<html lang="ar" dir="rtl">/);
  // The technical half, filled from what the shell passed, and the button that reads the record again rather than making somebody restart the app.
  assert.match(html, /id="detail"/);
  assert.match(html, /window\.clinic\.retryAddress\(\)/);
  // And nothing else: the page has no address of its own and no other command to call.
  assert.ok(!/window\.clinic\.(open|install|report|remove)\(/.test(html), 'the address page calls a certificate command');
});

test('the shell resolves the address before a window, and the three files that do it agree on the channel', () => {
  const main = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');
  // The defect itself: a destructure at module load is a throw inside Electron's start-up.
  assert.ok(!/const \{ ADDRESS \} = require\('\.\/address'\)/.test(main), 'main.js reads the address while it loads, which is the crash');
  assert.match(main, /function openTheRightWindow\(/);
  assert.match(main, /function createProblemWindow\(/);
  assert.match(main, /'address-problem\.html'/);
  // The page's button reaches the shell only if all three name the same channel: the page calls `retryAddress`, the preload exposes it, and the
  // main process answers it.
  const preload = fs.readFileSync(path.join(root, 'src', 'preload.js'), 'utf8');
  assert.match(preload, /retryAddress: \(\) => ipcRenderer\.invoke\('shell:address-retry'\)/);
  assert.match(main, /ipcMain\.handle\('shell:address-retry'/);
});

test('a retry that succeeds opens the window a clean start opens, and does not reuse the one that refused every navigation', () => {
  // #1245's review: the address page refuses every navigation for the life of its `webContents`. A page loaded into that window would keep the rule,
  // so the clinic's app would run in a window where a click on the clinic's own link does nothing. The handler creates the normal window and closes
  // the problem one - in that order, because closing the last window first would quit the app on the way.
  const main = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');
  const start = main.indexOf("ipcMain.handle('shell:address-retry'");
  assert.ok(start > 0, 'the retry handler is gone');
  const handler = main.slice(start, start + 1200);
  assert.match(handler, /createWindow\(\)/);
  assert.ok(!/loadFile\(/.test(handler), 'the retry loads a page into the window that refuses navigation');
  assert.match(handler, /problem\.destroy\(\)/);
  assert.ok(handler.indexOf('createWindow()') < handler.indexOf('problem.destroy()'), 'the retry closes its window before it opens the next one');
});

test('the packaged app ships the page it now opens', () => {
  // `package.json` ships `src/**` and `ui/**`; a page outside those two folders is a page that exists on disk and not in the installer.
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const files = manifest.build.files;
  assert.ok(files.includes('ui/**/*'), 'the build no longer ships ui/**, so the address page is not in the package');
  assert.ok(fs.existsSync(path.join(root, 'ui', 'address-problem.html')));
});
