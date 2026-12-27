import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * The three mistakes a `.nsh` makes that a reader passes and a build catches late - or worse, does not catch at all.
 *
 * Each one cost a real run:
 *
 * - a page wrote `$(ClinicOwnerEmailLabel)`, a string nothing declares. `makensis` draws the literal text `$(ClinicOwnerEmailLabel)` in the box, so the
 *   installer builds and the page is wrong. Nothing in the suite compared the strings a page names against the strings the tree declares;
 * - a page called a header function that only exists once `customHeader` is expanded. Compiling the pages on their own - which the capture build does to
 *   photograph them - failed with `resolving install function ...`, so there was no photograph at all;
 * - and the first attempt at that guard passed the function name bare, which `makensis` resolves while assembling, so the guard that was meant to run at
 *   run time failed at compile time with the same error it was written to avoid.
 */
const installer = path.resolve(import.meta.dirname, '..', 'installer');
const files = fs.readdirSync(installer).filter((name) => /\.(nsh|nsi)$/.test(name));
const sources = files.map((name) => [name, fs.readFileSync(path.join(installer, name), 'utf8')]);
/** Every line with its number, comments dropped: a string named in a comment is prose, not a reference. */
const code = (text) => text.split('\n').map((line, index) => [index + 1, line]).filter(([, line]) => !line.trim().startsWith(';'));

/** `name -> Set(language)` from every `LangString` the tree declares, and the languages it declares at all. */
const declared = new Map();
for (const [, text] of sources) {
  for (const [, name, language] of text.matchAll(/^\s*LangString\s+(\w+)\s+\$\{(LANG_\w+)\}/gm)) {
    if (!declared.has(name)) declared.set(name, new Set());
    declared.get(name).add(language);
  }
}
const languages = new Set([...declared.values()].flatMap((set) => [...set]));

test('every string a page names is one the tree declares, in every language it declares', () => {
  assert.ok(languages.size >= 2, `the tree declares ${languages.size} language(s): ${[...languages].join(', ')}`);
  const problems = [];
  for (const [name, text] of sources) {
    for (const [line, body] of code(text)) {
      for (const [, referenced] of body.matchAll(/\$\((\w+)\)/g)) {
        if (!declared.has(referenced)) problems.push(`${name}:${line} names $(${referenced}), which no LangString declares`);
        else {
          const missing = [...languages].filter((language) => !declared.get(referenced).has(language));
          if (missing.length > 0) problems.push(`${name}:${line} names $(${referenced}), declared without ${missing.join(', ')}`);
        }
      }
    }
  }
  // A `LangString` drawn with no text in a language an Arabic reader sees is the half-translated setup, so the second half of the rule is not decoration.
  assert.deepEqual(problems, []);
});

test('a function asked for by address is asked for by name, so the lookup happens when the page runs', () => {
  const bare = [];
  for (const [name, text] of sources) {
    for (const [line, body] of code(text)) {
      const call = body.match(/^\s*GetFunctionAddress\s+\S+\s+(.+?)\s*$/);
      if (call && !/^"[\w.]+"$/.test(call[1])) bare.push(`${name}:${line} passes ${call[1]} to GetFunctionAddress unquoted`);
    }
  }
  // Unquoted, `makensis` resolves the name while assembling and stops the build on a function this pass does not define - which is the error the guard
  // exists to survive. Quoted, the name is looked up when the page runs and a missing function is a zero.
  assert.deepEqual(bare, []);
});

test('the header macros a page calls are inserted where the pages are built', () => {
  const installerNsh = sources.find(([name]) => name === 'installer.nsh')?.[1] ?? '';
  // `customPageAfterChangeDir`, not `customHeader`: the pages are declared here, this macro is expanded after MUI2 has been included, and the page files
  // are compiled before it - which is the whole reason the headers are macros at all.
  const pages = installerNsh.match(/!macro customPageAfterChangeDir([\s\S]*?)\n!macroend/);
  assert.ok(pages, 'installer.nsh defines customPageAfterChangeDir');
  const inserted = new Set([...pages[1].matchAll(/!insertmacro\s+(\w+)/g)].map(([, name]) => name));
  for (const macro of ['ClinicHeaderFunction', 'ClinicAppointHeaderFunction', 'ClinicUpgradeHeaderFunction', 'SpecialtyHeaderFunction', 'BackupHeaderFunction']) {
    // The pages call their headers through `GetFunctionAddress` and survive one missing, which is exactly why nothing else would go red if this line
    // were dropped: the page would come up with no heading and the build would still pass. This assertion is the thing that notices.
    assert.ok(inserted.has(macro), `customHeader does not insert ${macro}, so the pages render with no heading and nothing else fails`);
  }
});
