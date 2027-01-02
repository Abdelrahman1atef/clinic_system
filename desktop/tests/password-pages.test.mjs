import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * #371 asked for a way to see the Owner's password on the setup page; the page that *appoints* an Owner, added later (#920), was written without it.
 * Nothing caught that, because the two pages are separate blocks in one file and neither test looked at the other.
 *
 * The invariant here is the one the product promised: every installer page that asks for a password also offers to show it, and the control reveals
 * the fields together - the two boxes are compared with each other, so a control that showed one and not the other would let them disagree while the
 * person is checking them.
 */
const installer = path.resolve(import.meta.dirname, '..', 'installer');

/** Each page is the block after an `nsDialogs::Create`, up to the next one: one dialog per page. */
function pages() {
  const found = [];
  for (const name of fs.readdirSync(installer).filter((file) => /\.(nsh|nsi)$/.test(file))) {
    const lines = fs.readFileSync(path.join(installer, name), 'utf8').split('\n');
    let current = null;
    lines.forEach((line, index) => {
      if (/^\s*nsDialogs::Create\b/.test(line)) {
        current = { file: name, line: index + 1, body: [] };
        found.push(current);
        return;
      }
      current?.body.push(line);
    });
  }
  return found;
}

test('every installer page that asks for a password offers to show it', () => {
  const passwordPages = pages().filter((page) => page.body.some((line) => /^\s*\$\{NSD_CreatePassword\}/.test(line)));
  assert.ok(passwordPages.length >= 2, 'the installer has the create page and the appoint page');

  const offenders = passwordPages
    .filter((page) => {
      const body = page.body.join('\n');
      return !(/\$\{NSD_CreateCheckbox\}[^\n]*\$\(ClinicShowPassword\)/.test(body) && /\$\{NSD_OnClick\} \$ClinicShowPassword RevealPassword/.test(body));
    })
    .map((page) => `${page.file}:${page.line}`);
  assert.deepEqual(offenders, [], `password pages with no show control: ${offenders.join(', ')}`);
});

test('the control reveals and hides both password boxes together', () => {
  const text = fs.readFileSync(path.join(installer, 'clinic-page.nsh'), 'utf8');
  const reveal = text.match(/Function RevealPassword[\s\S]*?FunctionEnd/)?.[0];
  assert.ok(reveal, 'RevealPassword is defined');
  for (const field of ['$ClinicPasswordField', '$ClinicPasswordAgainField']) {
    assert.match(reveal, new RegExp(`SendMessage \\${field} \\$\\{EM_SETPASSWORDCHAR\\} 0 0`), `${field} is shown`);
    assert.match(reveal, new RegExp(`SendMessage \\${field} \\$\\{EM_SETPASSWORDCHAR\\} 0x25CF 0`), `${field} is masked again`);
  }
});
