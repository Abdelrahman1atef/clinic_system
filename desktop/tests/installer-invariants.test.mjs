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
 * - the first attempt at that guard passed the function name bare, and the second quoted it: both are resolved while the script is assembled, so the
 *   guard failed at compile time with the same error it was written to avoid, twice. Only a variable defers the lookup.
 */
const installer = path.resolve(import.meta.dirname, '..', 'installer');
const files = fs.readdirSync(installer).filter((name) => /\.(nsh|nsi)$/.test(name));
const sources = files.map((name) => [name, fs.readFileSync(path.join(installer, name), 'utf8')]);
/** Every line with its number, comments dropped: a string named in a comment is prose, not a reference. */
const code = (text) => text.split('\n').map((line, index) => [index + 1, line]).filter(([, line]) => !line.trim().startsWith(';'));

/**
 * The macros and functions of each file, with the macro a function was defined inside.
 *
 * A function defined inside a `!macro` exists only in the passes that expand it, which is the whole reason this file has invariants about them.
 */
const blocks = [];
for (const [file, text] of sources) {
  const stack = [];
  text.split('\n').forEach((line, index) => {
    const openMacro = line.match(/^\s*!macro\s+(\w+)/);
    const closeMacro = /^\s*!macroend/.test(line);
    const openFunction = line.match(/^\s*Function\s+(\S+)/);
    const closeFunction = /^\s*FunctionEnd/.test(line);
    if (openMacro) {
      const block = { file, kind: 'macro', name: openMacro[1], lines: [] };
      blocks.push(block);
      stack.push(block);
      return;
    }
    if (closeMacro) {
      stack.pop();
      return;
    }
    if (openFunction) {
      const macro = [...stack].reverse().find((block) => block.kind === 'macro')?.name ?? null;
      const block = { file, kind: 'function', name: openFunction[1], macro, lines: [] };
      blocks.push(block);
      stack.push(block);
      return;
    }
    if (closeFunction) {
      stack.pop();
      return;
    }
    stack[stack.length - 1]?.lines.push([index + 1, line]);
  });
}
/** `function -> macro it was defined inside`, for the functions that only exist in one expansion. */
const definedInsideAMacro = new Map(blocks.filter((block) => block.kind === 'function' && block.macro).map((block) => [block.name, block.macro]));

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

test('a function asked for by address is named in a variable, not in a literal', () => {
  const problems = [];
  for (const [name, text] of sources) {
    for (const [line, body] of code(text)) {
      const call = body.match(/^\s*GetFunctionAddress\s+(\S+)\s+(.+?)\s*$/);
      if (!call) continue;
      // A literal is resolved while the script is assembled, quoted or not: `GetFunctionAddress $R9 "ClinicAppointPageHeader"` failed a build with the
      // same `resolving install function` error an unquoted name did, because the quotes make it a string literal rather than a value read at run time.
      // Only a variable defers the lookup, which is the point of asking for the address at all.
      if (!/^\$\w+$/.test(call[2])) problems.push(`${name}:${line} passes ${call[2]} to GetFunctionAddress, and only a variable defers the lookup`);
    }
  }
  assert.deepEqual(problems, []);
});

test('no page names a header function in a Call, because a bare name is resolved while the script is assembled', () => {
  const problems = [];
  for (const block of blocks) {
    for (const [line, body] of block.lines) {
      if (body.trim().startsWith(';')) continue;
      const call = body.match(/^\s*Call\s+(\S+)/);
      if (!call) continue;
      const target = call[1];
      // `Call $R9` and friends are the address form: the value was put there at run time and the assembler resolves nothing.
      if (/^\$/.test(target)) continue;
      // The uninstaller's page function is compiled into the uninstaller, whose page macro the template always expands, and no pass compiles the
      // uninstaller's pages on their own - so the shape that fails a build here cannot fail one there.
      if (target.startsWith('un.')) continue;
      const macro = definedInsideAMacro.get(target);
      // A call inside the same macro that defines the function is the one shape that always resolves: both are in the same expansion.
      if (macro !== undefined && block.macro !== macro) {
        problems.push(`${block.file}:${line} calls ${target}, which only exists inside !macro ${macro}`);
      }
    }
  }
  assert.deepEqual(problems, []);
});

test('a call through a register is a call through an address a GetFunctionAddress loaded', () => {
  const problems = [];
  for (const block of blocks.filter((entry) => entry.kind === 'function')) {
    const loaded = new Set();
    for (const [line, body] of block.lines) {
      if (body.trim().startsWith(';')) continue;
      const asked = body.match(/^\s*GetFunctionAddress\s+(\$\w+)\s+/);
      if (asked) loaded.add(asked[1]);
      const call = body.match(/^\s*Call\s+(\$(?:R?\d))\s*$/);
      if (call && !loaded.has(call[1])) problems.push(`${block.file}:${line} calls ${call[1]} in ${block.name}, and nothing loaded an address into it`);
    }
  }
  // `Call $R9` without the `GetFunctionAddress` is the same defect wearing the address form: it calls whatever was in the register.
  assert.deepEqual(problems, []);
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
