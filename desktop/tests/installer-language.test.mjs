import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * 079 (#592): the setup asks which language to run in before it draws anything, and the uninstaller follows that answer instead of asking again.
 *
 * The chain is three files and one upstream template, and every link can be removed without a compiler noticing:
 *
 * - `desktop/package.json` asks electron-builder for it: `displayLanguageSelector` is what makes its generated `.onInit` open with
 *   `!insertmacro MUI_LANGDLL_DISPLAY` (`!ifdef DISPLAY_LANG_SELECTOR` in `templates/nsis/installer.nsi`), and `installerLanguages` is what
 *   loads the two language files;
 * - `installer/installer.nsh` says what electron-builder cannot know: where the answer is written down, that the setup asks every time and the
 *   uninstaller never asks, and the two title strings the dialog draws;
 * - `installer/harness.nsi` asks the same question, so the photographed wizard is the one the owner meets.
 *
 * What this cannot assert is that electron-builder inserts the macro. That was checked once against a shipped setup - `KelanCare-Setup-0.1.0.exe`
 * from run 52256315858 carries `$PLUGINSDIR/LangDLL.dll` and the UTF-16 strings "KelanCare - choose the language" and the Arabic title, and the
 * uninstaller inside it carries neither - and the pull request records it. CI holds the three links it can read.
 */
const root = path.resolve(import.meta.dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const code = (text) => text.replace(/^\s*;.*$/gm, '');

test('the build asks for the language question, and loads both languages', () => {
  const nsis = JSON.parse(read('package.json')).build.nsis;
  assert.equal(nsis.displayLanguageSelector, true, 'nsis.displayLanguageSelector is what electron-builder turns into MUI_LANGDLL_DISPLAY');
  assert.equal(nsis.multiLanguageInstaller, true, 'nsis.multiLanguageInstaller is what makes one setup carry more than one language');
  assert.deepEqual(nsis.installerLanguages, ['en_US', 'ar_SA'], 'the two languages the build loads, English first - the dialog lists them in this order');
});

test('the harness asks the question, and asks it before any page', () => {
  // Comments dropped: this file's own comment above the macro names it, and a test a sentence satisfies is the kind of green that says nothing.
  // Case 2 of the fail-proofs caught exactly that in the first version of this assertion.
  const harness = code(read('installer/harness.nsi'));
  assert.match(harness, /^\s*!insertmacro MUI_LANGDLL_DISPLAY\s*$/m, 'the photographed wizard has to show the window the real one shows first');
  const header = harness.indexOf('!insertmacro customHeader');
  const dialog = harness.search(/^\s*!insertmacro MUI_LANGDLL_DISPLAY\s*$/m);
  assert.ok(header !== -1 && dialog !== -1, 'both macros are in the harness');
  assert.ok(header < dialog, 'the dialog is written after customHeader, which is where the two title strings are defined - before it, MUI draws its own default title');
});

test('the answer is written down where the uninstaller can read it, and the uninstaller does not ask again', () => {
  const installer = read('installer/installer.nsh');
  assert.match(installer, /!define MUI_LANGDLL_REGISTRY_ROOT "HKLM"/, 'a per-machine installation keeps its answer on the machine');
  assert.match(installer, /!define MUI_LANGDLL_REGISTRY_KEY "Software\\KelanCare\\Installer"/);
  assert.match(installer, /!define MUI_LANGDLL_REGISTRY_VALUENAME "Language"/);
  assert.match(installer, /!ifndef BUILD_UNINSTALLER\s*\n\s*!define MUI_LANGDLL_ALWAYSSHOW/, 'ALWAYSSHOW belongs to the setup pass: the uninstaller must not ask a second time');
  assert.match(code(installer), /!insertmacro MUI_LANGDLL_SAVELANGUAGE/, 'the setup writes the answer down');
  assert.match(code(installer), /ReadRegStr \$0 "\$\{MUI_LANGDLL_REGISTRY_ROOT\}" "\$\{MUI_LANGDLL_REGISTRY_KEY\}" "\$\{MUI_LANGDLL_REGISTRY_VALUENAME\}"/, 'the uninstaller reads it');
  assert.ok(!/MUI_UNGETLANGUAGE/.test(code(installer)), 'MUI_UNGETLANGUAGE shows the dialog when the value is missing, which is the second question this must never ask');
});

test('the dialog is ours in both languages', () => {
  const installer = read('installer/installer.nsh');
  assert.match(installer, /!define MUI_LANGDLL_WINDOWTITLE "\$\(LangPickTitle\)"/, 'the title is a LangString, so it follows the language');
  assert.match(installer, /!define MUI_LANGDLL_INFO "\$\(LangPickInfo\)"/);
  assert.match(installer, /LangString LangPickTitle \$\{LANG_ENGLISH\} "KelanCare - choose the language"/);
  assert.match(installer, /LangString LangPickTitle \$\{LANG_ARABIC\} "KelanCare - .+"/, 'the first window a person sees is translated too');
  // The probe's own list of titles, not a sentence about it: without the English title there, a dialog that came up with MUI's default title
  // would never be found and the lane would wait out its deadline instead of saying what was wrong.
  const probe = code(read('installer/capture-pages.ps1'));
  assert.match(probe, /^\s*\$titles = @\('KelanCare - choose the language'/m, 'the probe knows the title it is waiting for');
});
