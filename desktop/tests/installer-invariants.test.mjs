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

/**
 * #1119: a silent install could finish with `BACKUP_TARGET_DIR=` empty, and the machine then could not take an update at all - the update's first phase
 * is a backup, and it refuses to stop the clinic without one. The owner's decision of 25 December is that a same-machine backup destination is the
 * default, changeable during setup; the page has it, and the silent path never did.
 *
 * Two properties, and both are checked here as source because the Windows installer lane is what executes them:
 *
 *  - a silent run that supplied the key media but no destination gets the page's default and the same-disk acceptance the page would have asked for;
 *  - a silent run with no key media, on a machine with no destination either, is refused by name rather than installed into a state whose first update
 *    refuses. The existing destination is checked first, so an upgrade of a configured machine is not refused.
 *
 * The interactive page keeps its "leave both empty": the default can be changed, and a clinic that cannot spare a disk is a real clinic. The clinic's
 * screen states the consequence instead, which is the other half of this and is in the client.
 */
test('a silent install cannot finish without a backup destination (#1119)', () => {
  const entry = sources.find(([name]) => name === 'installer.nsh');
  assert.ok(entry, 'installer.nsh is not in the installer directory');
  const [, text] = entry;
  const silentAt = text.indexOf('${If} ${Silent}\n    ${If} $BackupKeyDir != ""');
  assert.ok(silentAt > -1, 'the silent backup rule is not in installer.nsh');

  // The default, and the same-disk acceptance the page asks for with a box: an unattended run has nobody to tick it.
  const defaultAt = text.indexOf('StrCpy $BackupTarget "C:\\ProgramData\\Kelancare\\Backups"', silentAt);
  const flagAt = text.indexOf('StrCpy $BackupSameDevice ${BST_CHECKED}', silentAt);
  assert.ok(defaultAt > silentAt, 'a silent install with key media and no destination does not get the default');
  assert.ok(flagAt > defaultAt, 'the default destination is not accepted on the clinic data disk');

  // The refusal: named variables, the default, the separate-media rule, a non-zero exit - and only when the machine has no destination already.
  const envAt = text.indexOf('StrCpy $0 "BACKUP_TARGET_DIR"', silentAt);
  const existingAt = text.indexOf('${If} $BackupEnvValue == ""', silentAt);
  assert.ok(envAt > silentAt && existingAt > envAt, 'the refusal does not check for a destination the machine already has');
  const refusal = text.slice(existingAt, text.indexOf('${EndIf}', existingAt));
  for (const needle of ['KELANCARE_BACKUP_KEY_DIR', 'KELANCARE_BACKUP_TARGET', 'KELANCARE_BACKUP_SAME_DEVICE', 'cannot take an update', 'SetErrorLevel 13']) {
    assert.ok(refusal.includes(needle), `the refusal does not say ${needle}`);
  }

  // And the wizard is untouched: the page still offers to install without backups, which is the decision this does not take away.
  const page = sources.find(([name]) => name === 'backup-page.nsh');
  assert.ok(page, 'backup-page.nsh is not in the installer directory');
  assert.match(page[1], /Leave both empty to install without backups/);
});

/**
 * #1119, the finding on the first head of this change: the result file recorded that the same-disk copy had been "accepted on the page" on a run where no
 * page was shown. A silent install that supplies the key media has no page, and the record a support engineer reads six months later has to match who
 * answered. So the line is chosen by whether a page existed, and the silent branch carries the basis as well as the outcome.
 */
test('the same-disk acceptance names who accepted it (#1119)', () => {
  const entry = sources.find(([name]) => name === 'installer.nsh');
  assert.ok(entry, 'installer.nsh is not in the installer directory');
  const [, text] = entry;

  const at = text.indexOf('-BackupTargetSameDevice');
  assert.ok(at > -1, 'the same-device flag is not passed to the payload');
  const slice = text.slice(at, text.indexOf('nsExec::ExecToLog', at));
  const elseAt = slice.indexOf('${Else}');
  assert.ok(slice.includes('${If} ${Silent}') && elseAt > -1, 'the same-device result line is not chosen by whether a page was shown');
  const silentPart = slice.slice(0, elseAt);
  const pagePart = slice.slice(elseAt);
  assert.ok(!/on the page/.test(silentPart), 'the silent run still records the acceptance as given on a page');
  assert.ok(/no page was shown/.test(silentPart), 'the silent run does not say there was no page');
  assert.ok(/on the page/.test(pagePart), 'the interactive run no longer records the page');

  // And the default's own line says why the acceptance was applied, not only that it was.
  const defaultAt = text.indexOf('StrCpy $BackupTarget "C:\\ProgramData\\Kelancare\\Backups"');
  assert.ok(defaultAt > -1, 'the silent default is not in installer.nsh');
  const defaultSlice = text.slice(defaultAt, defaultAt + 900);
  assert.ok(defaultSlice.includes('no page to ask on') && defaultSlice.includes('KELANCARE_BACKUP_KEY_DIR'), 'the silent default does not record the basis for applying the acceptance');
});
