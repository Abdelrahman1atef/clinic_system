import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// The instructions only: a comment that describes the check is not the check.
const installer = readFileSync(new URL('../installer/installer.nsh', import.meta.url), 'utf8')
  .split(/\r?\n/)
  .filter((line) => !line.trim().startsWith(';'))
  .join('\n');

test('a managed install\'s values file is refused by its encoding, before a value is read from it (#481)', () => {
  const reader = /Function ReadClinicValues[\s\S]*?\nFunctionEnd/.exec(installer)?.[0] ?? '';
  const firstValue = reader.indexOf('FileReadUTF16LE');
  assert.ok(firstValue > 0, 'the reader is one function, and it reads UTF-16');
  const before = reader.slice(0, firstValue);
  // FF FE, the two bytes `FileReadUTF16LE` needs: any other start is another encoding, and it is read as nonsense and not as nothing.
  const check = /FileOpen \$R8 "\$ClinicValuesFile" r\n\s*FileReadByte \$R8 \$R9\n\s*FileReadByte \$R8 \$R7\n\s*FileClose \$R8\n\s*\$\{If\} "\$R9 \$R7" != "255 254"\n([\s\S]*?)\n\s*Return\n/.exec(before);
  assert.ok(check, 'the first two bytes are looked at before the first value is read');
  // One empty answer is what makes the silent path refuse with exit code 1, and the line is all that whoever wrote the deployment will see.
  assert.match(check[1], /StrCpy \$ClinicNameEn ""/);
  assert.match(check[1], /AppendResultLine "clinic: not created - \$ClinicValuesFile \$R8; save it as UTF-16 little-endian with a byte order mark/);
});
