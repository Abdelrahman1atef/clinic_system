import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const installer = readFileSync(new URL('../installer/installer.nsh', import.meta.url), 'utf8');
const lines = installer.split(/\r?\n/);
const messages = readFileSync(new URL('../installer/setup-messages.nsh', import.meta.url), 'utf8');
/** `name -> { ENGLISH, ARABIC }`, from every `LangString` the setup declares for its boxes and pages. */
const strings = new Map();
for (const [, name, language, text] of `${installer}\n${messages}`.matchAll(/^\s*LangString (\w+) \$\{LANG_(\w+)\} "([^"]*)"/gm)) {
  strings.set(name, { ...strings.get(name), [language]: text });
}
/** The variables a sentence reads: `$R0`, `$TEMP`. `$\r$\n` is a line break and not one of them. */
const variables = (text) => [...text.matchAll(/\$([A-Za-z0-9]+)/g)].map(([, name]) => name).sort();
/** The message boxes a person reads, one line each, with the line they are on. */
const boxes = lines.flatMap((text, i) => (/^\s*MessageBox\s/.test(text) ? [{ text, line: i + 1 }] : []));

test('the recovery-code box says where this setup puts the tool, and promises nothing that is not there yet (#609)', () => {
  assert.equal(boxes.filter(({ text }) => text.includes('$(MsgRecoveryCode)')).length, 1, 'one box shows the recovery code');
  const { ENGLISH, ARABIC } = strings.get('MsgRecoveryCode');
  // The sentence about the tool is a value, not a promise: `WriteResetTool` runs before this box and sets `$ResetToolNote` to either where the tool is
  // or which of its three files did not arrive (#674). The box still says what the setup does, never that the tool is in the folder regardless, and it
  // does not mention the shortcut - the intent of #609 is unchanged, and the variable serves it better than the literal did.
  assert.ok(ENGLISH.endsWith('$\\r$\\n$ResetToolNote'), ENGLISH);
  assert.ok(ARABIC.endsWith('$\\r$\\n$ResetToolNote'), ARABIC);
  assert.doesNotMatch(ENGLISH, /shortcut|Start menu/i);
  assert.doesNotMatch(ARABIC, /اختصار|قائمة ابدأ/);
});

test('every box is read in the language chosen at the start (#595)', () => {
  assert.ok(boxes.length >= 15, `the scan found ${boxes.length} boxes`);
  for (const { text, line } of boxes) {
    const name = /^\s*MessageBox \S+ "\$\((\w+)\)"/.exec(text)?.[1];
    assert.ok(name, `installer.nsh:${line} says a sentence in one language only`);
    const { ENGLISH, ARABIC } = strings.get(name) ?? {};
    assert.ok(ENGLISH && ARABIC, `${name} is written in both languages`);
    assert.match(ARABIC, /[\u0600-\u06FF]/, `${name} is Arabic in Arabic`);
    // A code, a step or a folder dropped in translation is a box that tells one reader less than the other.
    assert.deepEqual(variables(ARABIC), variables(ENGLISH), `${name} reads the same values in both languages`);
  }
});

test('the sentences are declared after the languages are loaded (#595)', () => {
  const header = installer.slice(installer.indexOf('!macro customHeader'), installer.indexOf('!macroend', installer.indexOf('!macro customHeader')));
  assert.match(header, /^\s*!insertmacro SetupMessageStrings$/m);
  assert.match(installer, /^!include "\$\{__FILEDIR__\}\\setup-messages\.nsh"$/m);
});

test('a box that sends the person to a file names the one that holds the reason (#684)', () => {
  // `kelancare-setup.log` is the transcript of `install-host.ps1` and of nothing else. What every later step said is in `kelancare-setup-result.txt`.
  const sends = [...strings].filter(([, { ENGLISH }]) => /kelancare-setup[\w-]*\.(log|txt)/.test(ENGLISH));
  assert.ok(sends.length >= 7, `the scan found ${sends.length} messages that name a file`);
  for (const [name, { ENGLISH, ARABIC }] of sends) {
    for (const text of [ENGLISH, ARABIC]) assert.ok(text.includes('kelancare-setup-result.txt'), `${name} names only the log: ${text}`);
  }
});


test('the installer stops and returns the native setup failure instead of reporting success (#749)', () => {
  const body = installer.slice(installer.indexOf('!macro customInstall'), installer.indexOf('!macroend', installer.indexOf('!macro customInstall')));
  const call = body.indexOf('\\payload\\install-host.ps1');
  const remember = body.indexOf('StrCpy $1 $0', call);
  const exit = body.indexOf('SetErrorLevel $1', remember);
  const quit = body.indexOf('Quit', exit);
  const owner = body.indexOf('Call CreateOwnerStep', quit);
  assert.ok(call >= 0 && call < remember && remember < exit && exit < quit && quit < owner);
  assert.match(body.slice(remember, quit), /\$\{If\} \$1 != 0[\s\S]*SetErrorLevel \$1/);
});
