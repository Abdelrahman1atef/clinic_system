import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { SCRIPT, addressesFrom, checkCommand, classify, describe, elevatedRepairCommand, markNotice, noticeFile, noticeShown, repair } from '../src/address-repair.js';

/**
 * T029 (079 WP-06): the shell's half of the repair - the elevated command, what an exit code means, and the line the log gets.
 *
 * The repair itself is `desktop/installer/repair-address.ps1`, and its decision is held by cases in `test-join-host.ps1` on the Windows lanes. What is
 * held here is everything that can be wrong on any platform: a command line that would break on a path with a space, an exit code read as the wrong
 * outcome, and a log line that does not say what changed.
 */

test('the command runs the repair elevated, with every value quoted as one argument', () => {
  const { program, args } = elevatedRepairCommand('C:\\Program Files\\KelanCare\\resources\\repair-address.ps1', 'C:\\ProgramData\\Kelancare', 'C:\\Temp\\out.txt');
  assert.equal(program, 'powershell');
  const script = args[args.length - 1];
  assert.match(script, /-Verb RunAs/, 'the repair writes a trust input, so it asks for elevation');
  assert.match(script, /-Wait/, 'the shell has to know when it finished before it opens a window');
  assert.match(script, /'"C:\\Program Files\\KelanCare\\resources\\repair-address\.ps1"'/, 'a path with a space is one argument');
  assert.match(script, /-DataRoot/);
});

test('a value that would end the quoting is refused rather than carried into an elevated process', () => {
  for (const value of ["C:\\Temp\\a'b.ps1", 'C:\\Temp\\"b".ps1', 'C:\\Temp\\$x.ps1', 'C:\\Temp\\`x.ps1', 'C:\\Temp\\a\nb.ps1']) {
    assert.throws(() => elevatedRepairCommand(value, 'C:\\ProgramData\\Kelancare', 'C:\\Temp\\out.txt'), /cannot carry/, `it accepted ${JSON.stringify(value)}`);
  }
  assert.throws(() => elevatedRepairCommand('', 'C:\\ProgramData\\Kelancare', 'C:\\Temp\\out.txt'), /needs a script path/);
});

test('the exit codes mean the four things the repair can say', () => {
  assert.equal(classify(0), 'repaired');
  assert.equal(classify(2), 'refused');
  assert.equal(classify(3), 'nothing');
  // 4 is its own answer, not "nothing": the record names the clinic by address, and somebody has to join the machine again.
  assert.equal(classify(4), 'cannot');
  assert.equal(classify(1), 'failed');
  assert.equal(classify(null), 'failed');
});

test('the log line says what changed, and a refusal says nothing was changed', () => {
  assert.match(describe({ outcome: 'repaired', output: 'repair: 192.168.1.50 -> 192.168.1.99' }), /192\.168\.1\.50 -> 192\.168\.1\.99/);
  const refused = describe({ outcome: 'refused', output: 'repair: the name now answers at 192.168.1.99 with a root this machine does not trust' });
  assert.match(refused, /does not trust/);
  assert.match(refused, /nothing was changed/);
  assert.match(describe({ outcome: 'nothing', output: '' }), /no repair was needed/);
  // A record that names the clinic by address is not "nothing to repair" - it is a machine somebody has to act on, and the line says so.
  assert.match(describe({ outcome: 'cannot', output: 'repair: run the setup again and join the clinic by name' }), /cannot be repaired from here/);
  assert.match(describe({ outcome: 'declined', detail: 'the operation was cancelled' }), /the repair was not run/);
});

test('a refused elevation is reported as a person declining, not as a fault', async () => {
  const result = await repair({
    scriptPath: 'C:\\r\\repair-address.ps1',
    dataRoot: 'C:\\ProgramData\\Kelancare',
    run: async () => {
      throw new Error('The operation was canceled by the user.');
    },
  });
  assert.equal(result.outcome, 'declined');
  assert.match(result.detail, /canceled/);
});

test('a repair that runs reads the exit code the child reported', async () => {
  const result = await repair({
    scriptPath: 'C:\\r\\repair-address.ps1',
    dataRoot: 'C:\\ProgramData\\Kelancare',
    run: async () => ({ stdout: '2\n' }),
  });
  // Exit 2 is a refusal: the name answered with a root this machine does not trust, and nothing was written.
  assert.equal(result.outcome, 'refused');
  assert.equal(result.code, 2);
  assert.equal(SCRIPT, 'repair-address.ps1');
});

test('the check runs the script at this user\'s privilege, writing nothing and asking for nothing', () => {
  const { program, args } = checkCommand('C:\\Program Files\\KelanCare\\resources\\repair-address.ps1', 'C:\\ProgramData\\Kelancare');
  assert.equal(program, 'powershell');
  // No `Start-Process` and no `-Verb RunAs`: the whole point of the check is that a clinic which is merely switched off raises no prompt.
  const joined = args.join(' ');
  assert.doesNotMatch(joined, /Start-Process/);
  assert.doesNotMatch(joined, /RunAs/);
  assert.ok(args.includes('-Check'));
  assert.ok(args.includes('C:\\Program Files\\KelanCare\\resources\\repair-address.ps1'), 'the script is one argument, whatever its path');
  assert.ok(args.includes('C:\\ProgramData\\Kelancare'));
});

test('a check that says there is something to repair reads as `would`, not as repaired', async () => {
  const result = await repair({
    scriptPath: 'C:\\r\\repair-address.ps1',
    dataRoot: 'C:\\ProgramData\\Kelancare',
    check: true,
    run: async () => ({ stdout: 'repair: the clinic answers at 192.168.1.99 and presents the root this machine trusts\n' }),
  });
  assert.equal(result.outcome, 'would');
  // And the word is not the one that means a write happened: a caller that confuses the two reports a repair that never ran.
  assert.notEqual(result.outcome, 'repaired');
});

test('a check that found nothing to repair is `nothing`, and a refusal is `refused`', async () => {
  const nothing = await repair({
    scriptPath: 'C:\\r\\repair-address.ps1',
    dataRoot: 'C:\\ProgramData\\Kelancare',
    check: true,
    run: async () => {
      const error = new Error('the script exited 3');
      error.code = 3;
      error.stdout = 'repair: the clinic\'s name does not answer on this network\n';
      throw error;
    },
  });
  assert.equal(nothing.outcome, 'nothing');
  assert.equal(nothing.code, 3);
  assert.match(nothing.output, /does not answer/);
  const refused = await repair({
    scriptPath: 'C:\\r\\repair-address.ps1',
    dataRoot: 'C:\\ProgramData\\Kelancare',
    check: true,
    run: async () => {
      const error = new Error('the script exited 2');
      error.code = 2;
      error.stdout = 'repair: the name now answers at 192.168.1.99 with a root this machine does not trust\n';
      throw error;
    },
  });
  assert.equal(refused.outcome, 'refused');
});

test('a check on a record that names an address is `cannot`, which is not the same as `nothing`', async () => {
  const result = await repair({
    scriptPath: 'C:\\r\\repair-address.ps1',
    dataRoot: 'C:\\ProgramData\\Kelancare',
    check: true,
    run: async () => {
      const error = new Error('the script exited 4');
      error.code = 4;
      error.stdout = 'repair: this machine recorded the clinic by address (192.168.1.50), so there is no name to ask the network about\n';
      throw error;
    },
  });
  assert.equal(result.outcome, 'cannot');
  assert.equal(result.code, 4);
});

test('the two addresses the screen shows are read back from the line the repair printed', () => {
  assert.deepEqual(addressesFrom('repair: the clinic answers at 192.168.1.99 and presents the root this machine trusts\nrepair: 192.168.1.50 -> 192.168.1.99; this machine now points at the clinic where it answers\n'), {
    from: '192.168.1.50',
    to: '192.168.1.99',
  });
  // No line, no addresses - and the page then says the record changed without naming them, which is still true.
  assert.equal(addressesFrom('repair: the clinic\'s name does not answer on this network'), null);
  assert.equal(addressesFrom(''), null);
});

test('the notice is shown once per computer, and a notice that cannot be written is shown again rather than lost', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'repair-notice-'));
  const file = noticeFile(dir);
  assert.equal(noticeShown(file), false, 'a computer that has never been repaired has no notice');
  markNotice(file);
  assert.equal(noticeShown(file), true);
  // A path that cannot be written is not a failure: the notice is shown again next time, which is the safe direction.
  markNotice(path.join(file, 'impossible', 'notice.json'));
  assert.equal(noticeShown(file), true);
});
