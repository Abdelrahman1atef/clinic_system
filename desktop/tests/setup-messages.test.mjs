import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const installer = readFileSync(new URL('../installer/installer.nsh', import.meta.url), 'utf8');
/** The message boxes a person reads, one line each. */
const boxes = installer.split(/\r?\n/).filter((line) => /^\s*MessageBox\s/.test(line));

test('the recovery-code box says where this setup puts the tool, and promises nothing that is not there yet (#609)', () => {
  const code = boxes.filter((box) => box.includes('$R0'));
  assert.equal(code.length, 1, 'one box shows the recovery code');
  // The box is shown before `WriteResetTool` copies the tool and writes the Start menu shortcut, and either can fail. So it says what the setup does,
  // not that the tool is already in the folder, and it does not mention the shortcut.
  assert.ok(code[0].includes('$\\r$\\nThis setup puts the tool in $ClinicHost\\bin."'), code[0]);
  assert.doesNotMatch(code[0], /shortcut|Start menu/i);
});
