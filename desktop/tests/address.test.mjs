import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { checkAddress } from '../scripts/address.mjs';
import { BROWSER, DROP, KEEP, decide, sameOrigin } from '../src/navigation.js';

// T021 (079 WP-27): the address is baked into a shipped build, so the rules that make a build shippable are checked here rather than on a
// clinic's machine. Each refusal names the problem, because the person building it needs to know which rule they broke.
const root = path.resolve(import.meta.dirname, '..');

test('accepts the two shapes a customer can have', () => {
  assert.deepEqual(checkAddress('https://clinic.local'), { ok: true, address: 'https://clinic.local' });
  assert.deepEqual(checkAddress('https://smile.kelancare.app'), { ok: true, address: 'https://smile.kelancare.app' });
  assert.deepEqual(checkAddress('https://clinic.local:8443'), { ok: true, address: 'https://clinic.local:8443' });
});

test('refuses plain http, which the API guards would refuse at run time', () => {
  assert.equal(checkAddress('http://clinic.local').problem, 'not-https');
});

test('refuses a path, a trailing slash and credentials', () => {
  assert.equal(checkAddress('https://clinic.local/').problem, 'trailing-slash');
  assert.equal(checkAddress('https://clinic.local/app').problem, 'has-path');
  assert.equal(checkAddress('https://user:pw@clinic.local').problem, 'has-credentials');
  assert.equal(checkAddress('https://clinic.local/?a=1').problem, 'has-path');
});

test('refuses nothing at all, with its own problem rather than a generic one', () => {
  assert.equal(checkAddress(undefined).problem, 'missing');
  assert.equal(checkAddress('   ').problem, 'missing');
  assert.equal(checkAddress('clinic.local').problem, 'not-a-url');
});

// The CLI mode is what the build step calls, so it is tested the same way the build uses it: by running the file.
test('the build calls this file and gets the normalized address, or a named refusal', () => {
  const script = path.join(root, 'scripts', 'address.mjs');
  const run = (arg) => {
    try {
      return { code: 0, out: execFileSync(process.execPath, [script, arg], { encoding: 'utf8' }).trim() };
    } catch (error) {
      return { code: error.status, out: String(error.stderr ?? '').trim() };
    }
  };
  assert.deepEqual(run('HTTPS://Clinic.Local'), { code: 0, out: 'https://clinic.local' });
  assert.deepEqual(run('http://clinic.local'), { code: 1, out: 'not-https' });
  assert.deepEqual(run('https://clinic.local?x=1'), { code: 1, out: 'has-path' });
});

// The build step is what compiles the address in (`src/address.js` reads what it wrote). A build with no address must refuse rather than ship a
// shell that opens nothing, and the value it compiles is the normalized one.
test('the build step refuses a build with no address, and compiles the normalized one', () => {
  const script = path.join(root, 'scripts', 'embed-address.mjs');
  const run = (value) => {
    const env = { ...process.env };
    delete env.CLINIC_ADDRESS;
    if (value !== undefined) env.CLINIC_ADDRESS = value;
    try {
      return { code: 0, out: execFileSync(process.execPath, [script], { encoding: 'utf8', env }).trim() };
    } catch (error) {
      return { code: error.status, out: String(error.stderr ?? '').trim() };
    }
  };

  const missing = run(undefined);
  assert.equal(missing.code, 1);
  assert.match(missing.out, /CLINIC_ADDRESS was refused \(missing\)/);

  const wrong = run('http://clinic.local');
  assert.equal(wrong.code, 1);
  assert.match(wrong.out, /not-https/);

  assert.deepEqual(run('HTTPS://Clinic.Local'), { code: 0, out: 'https://clinic.local' });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, 'src', 'generated', 'address.json'), 'utf8')), {
    address: 'https://clinic.local',
  });
  // And the installer's copy carries the same value, with no placeholder left in it.
  const installer = fs.readFileSync(path.join(root, 'installer', 'generated', 'trust-root.ps1'), 'utf8');
  // The compiled value, whatever the variable is called: `-Address` (079 WP-06) made `$compiledAddress` the one the build substitutes into, and
  // the assertion is about the substitution having happened, not about the name beside it.
  assert.ok(installer.includes("'https://clinic.local'"));
  assert.ok(installer.includes('$compiledAddress ='));
  assert.ok(!installer.includes('@@CLINIC_ADDRESS@@'));
});

// The window's navigation rule, as a pure function - the same cases the Tauri shell asserted, because they are about URLs and not about a toolkit.
test('the clinic address and nothing that merely starts with it is the same origin', () => {
  const address = 'https://clinic.local';
  assert.equal(sameOrigin(address, 'https://clinic.local'), true);
  assert.equal(sameOrigin(address, 'https://clinic.local/appointments'), true);
  assert.equal(sameOrigin(address, 'https://CLINIC.local/'), true);
  // The four shapes a prefix check gets wrong.
  assert.equal(sameOrigin(address, 'https://clinic.local.evil.com/'), false);
  assert.equal(sameOrigin(address, 'https://clinic.local@evil.com/'), false);
  assert.equal(sameOrigin(address, 'https://clinic.locale/'), false);
  assert.equal(sameOrigin(address, 'http://clinic.local/'), false);
  assert.equal(sameOrigin('https://clinic.local:8443', 'https://clinic.local:8444/'), false);
  assert.equal(sameOrigin(address, 'not a url'), false);
});

test('a link leaves the window only through the system browser, and only when it is http or https', () => {
  const address = 'https://clinic.local';
  assert.equal(decide(address, 'https://clinic.local/appointments'), KEEP);
  assert.equal(decide(address, 'https://lab.example/portal'), BROWSER);
  assert.equal(decide(address, 'http://supplier.example/'), BROWSER);
  // The opener performs no scope check of its own, so these stop here rather than opening whatever they name.
  assert.equal(decide(address, 'file:///C:/Windows/System32/cmd.exe'), DROP);
  assert.equal(decide(address, 'smb://fileserver/share'), DROP);
  assert.equal(decide(address, 'javascript:alert(1)'), DROP);
  assert.equal(decide(address, 'not a url'), DROP);
});

// T029 (079 WP-06, the machine that joins): a workstation's setup is built once and installed on many machines, so the address it must open is the
// host's and not the one compiled into it. The rules that make reading a recorded address safe are asserted here rather than described in a comment.
const require = createRequire(import.meta.url);
const { RECORD_FILE, readRecorded, recordedFile, resolveAddress } = require('../src/address.js');

test('the join\'s record is what the shell opens, and the compiled address is only the fallback', () => {
  assert.equal(resolveAddress({ recorded: 'https://host.local', compiled: 'https://built.local' }), 'https://host.local');
  assert.equal(resolveAddress({ recorded: null, compiled: 'https://built.local' }), 'https://built.local');
  // Neither is a refusal, not a guess: a machine that joined nothing and was built for nothing has nowhere to go.
  assert.throws(() => resolveAddress({ recorded: null, compiled: '' }), /has no clinic address/);
});

test('a record that exists and cannot be used refuses rather than falling back to the compiled address', () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-address-'));
  try {
    const file = path.join(work, RECORD_FILE);
    fs.writeFileSync(file, JSON.stringify({ address: 'https://clinic.local' }));
    assert.equal(readRecorded(file), 'https://clinic.local');
    // Absent is not an error: that is every machine that was installed as its own host.
    assert.equal(readRecorded(path.join(work, 'nothing.json')), null);
    // Present and wrong is an error, and the refusal names which rule it broke - the same rules the build applies.
    for (const [body, pattern] of [
      [JSON.stringify({ address: 'http://clinic.local' }), /not-https/],
      [JSON.stringify({ address: 'https://clinic.local/app' }), /has-path/],
      [JSON.stringify({ address: 'https://user:pw@clinic.local' }), /has-credentials/],
      [JSON.stringify({}), /missing/],
      ['not json at all', /not JSON/],
    ]) {
      fs.writeFileSync(file, body);
      assert.throws(() => readRecorded(file), pattern);
    }
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

test('the record is read from ProgramData, where the installer\'s ACLs already apply', () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-programdata-'));
  try {
    const dir = path.join(work, 'KelanCare');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, RECORD_FILE), JSON.stringify({ address: 'https://host.clinic.local' }));
    // Run the resolution the way the shell does it, in a process whose ProgramData is the temporary one.
    const out = execFileSync(process.execPath, ['-e',
      "process.stdout.write(require(process.argv[1]).ADDRESS)",
      path.join(root, 'src', 'address.js'),
    ], { encoding: 'utf8', env: { ...process.env, ProgramData: work } }).trim();
    assert.equal(out, 'https://host.clinic.local');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// T029 (079 WP-06): the packaged shell ships `src/**` and `ui/**` and nothing else, so a `require` that reaches outside `src` throws before a window
// exists - which is what a launch timeout on a real machine is, and what `desktop-check` could not see because it runs on disk, where the file it
// reached for is still there.
test('the shell reaches nothing outside src, because that is all the package ships', () => {
  for (const file of ['address.js', 'address-rules.js']) {
    const text = fs.readFileSync(path.join(root, 'src', file), 'utf8');
    for (const match of text.matchAll(/require\(['"]([^'"]+)['"]\)/g)) {
      assert.ok(!match[1].startsWith('../'), `${file} requires ${match[1]}, which is outside src: the packaged app ships src/** and ui/** only`);
    }
  }
});
