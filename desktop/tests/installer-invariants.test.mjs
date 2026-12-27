import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * The two mistakes a `.nsh` makes that a reader passes and a build catches late - or worse, does not catch at all.
 *
 * Each one cost a real run:
 *
 * - a page wrote `$(ClinicOwnerEmailLabel)`, a string nothing declares. `makensis` draws the literal text `$(ClinicOwnerEmailLabel)` in the box, so the
 *   installer builds and the page is wrong. Nothing compared the strings a page names against the strings the tree declares;
 * - a page called a header function that exists only inside a `!macro`. The pass that compiles the pages on their own - the one that photographs them -
 *   expands none of those macros, so the call stopped the build at assembly time: `resolving install function "ClinicAppointPageHeader"`. Six attempts
 *   went into making the call survive, including three that asked for the address first, and `GetFunctionAddress` resolves its argument while assembling
 *   too. The answer was to stop calling a function that only some passes define: those pages have no MUI header now, and the sentence it carried is the
 *   first line of the page's own text.
 */
const installer = path.resolve(import.meta.dirname, '..', 'installer');
const files = fs.readdirSync(installer).filter((name) => /\.(nsh|nsi)$/.test(name));
const sources = files.map((name) => [name, fs.readFileSync(path.join(installer, name), 'utf8')]);

/** Every line with its number, comments dropped: a string named in a comment is prose, not a reference. */
const code = (text) => text.split('\n').map((line, index) => [index + 1, line]).filter(([, line]) => !line.trim().startsWith(';'));

/**
 * The macros and functions of each file, with the macro a function was defined inside.
 *
 * A function defined inside a `!macro` exists only in the passes that expand it, which is the whole reason this file has an invariant about them.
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
/** The functions that exist wherever the file is compiled, which a page may call by name. */
const definedAtTopLevel = new Set(blocks.filter((block) => block.kind === 'function' && !block.macro).map((block) => block.name));

/** `name -> Set(language)` from every `LangString` the tree declares, and the languages it declares at all. */
const declared = new Map();
for (const [, text] of sources) {
  for (const [, name, language] of text.matchAll(/^\s*LangString\s+(\w+)\s+\$\{(LANG_\w+)\}/gm)) {
    if (!declared.has(name)) declared.set(name, new Set());
    declared.get(name).add(language);
  }
}
const languages = new Set([...declared.values()].flatMap((set) => [...set]));

/** The macros the installer expands where its pages are built, which is the only place a page's header can come from. */
const pagesMacro = sources.find(([name]) => name === 'installer.nsh')?.[1].match(/!macro customPageAfterChangeDir([\s\S]*?)\n!macroend/);
const insertedByThePagesMacro = new Set([...(pagesMacro?.[1] ?? '').matchAll(/!insertmacro\s+(\w+)/g)].map(([, name]) => name));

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

test('a page only calls a function the pages macro defines, and the pages macro is where the headers are inserted', () => {
  assert.ok(pagesMacro, 'installer.nsh defines customPageAfterChangeDir');
  const problems = [];
  for (const block of blocks) {
    for (const [line, body] of block.lines) {
      if (body.trim().startsWith(';')) continue;
      const call = body.match(/^\s*Call\s+(\S+)/);
      if (!call) continue;
      const target = call[1];
      // `Call $R9` is a call through an address: the assembler resolves nothing, so this rule has nothing to say about it.
      if (/^\$/.test(target)) continue;
      // Defined outside any macro, so the name exists wherever this file is compiled.
      if (definedAtTopLevel.has(target)) continue;
      // The uninstaller's pages are compiled into the uninstaller, whose page macro (`customUnWelcomePage`) the template always expands, and no pass in this
      // tree compiles the uninstaller's pages on their own - so the shape that stops the installer's pages cannot stop these.
      if (target.startsWith('un.')) continue;
      const macro = definedInsideAMacro.get(target);
      if (macro === undefined) {
        problems.push(`${block.file}:${line} calls ${target}, which nothing in desktop/installer defines`);
        continue;
      }
      // A call inside the same macro that defines the function is the one shape that always resolves: both are in the same expansion.
      if (block.macro === macro) continue;
      // And a bare call is safe when the macro is inserted where the pages are built, because that is the expansion the page is compiled in.
      if (insertedByThePagesMacro.has(macro)) continue;
      problems.push(`${block.file}:${line} calls ${target}, which only exists inside !macro ${macro}, and customPageAfterChangeDir does not insert it`);
    }
  }
  assert.deepEqual(problems, []);
  for (const macro of ['ClinicHeaderFunction', 'SpecialtyHeaderFunction', 'BackupHeaderFunction']) {
    // The pages that do have a header call it bare, which is why the insert line is the only thing standing between them and the same build error: drop it
    // and the function stops existing, and nothing else in the tree would notice.
    assert.ok(insertedByThePagesMacro.has(macro), `customPageAfterChangeDir does not insert ${macro}, so the pages that call it stop compiling`);
  }
});
