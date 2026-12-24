import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const installer = readFileSync(new URL('../installer/installer.nsh', import.meta.url), 'utf8');
const lines = installer.split(/\r?\n/);
/** The message boxes a person reads, one line each, with the line they are on. */
const boxes = lines.flatMap((text, i) => (/^\s*MessageBox\s/.test(text) ? [{ text, line: i + 1 }] : []));

test('the recovery-code box promises nothing that a later step has still to do (#609)', () => {
  const code = boxes.filter(({ text }) => text.includes('$R0'));
  assert.equal(code.length, 1, 'one box shows the recovery code');
  // The Start menu shortcut is written by `WriteResetTool`, after this box, and that step can fail with a box of its own.
  const after = lines.slice(code[0].line, lines.indexOf('FunctionEnd', code[0].line));
  assert.ok(after.some((text) => /^\s*Call WriteResetTool\b/.test(text)), 'the shortcut is written after the box is closed');
  assert.doesNotMatch(code[0].text, /shortcut|Start menu/i);
  // The folder is true either way, and it is what the person needs when there is no shortcut.
  assert.match(code[0].text, /\$ClinicHost\\bin/);
});
