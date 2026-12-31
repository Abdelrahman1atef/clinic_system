import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * 062 (FR-005, FR-050, FR-051): the export plumbing is guarded by three rules.
 *  1. The application page is never printed - every print goes through a built PDF (`printPdf`), so `window.print(` is refused.
 *  2. A generated file leaves the app through the kit's `saveBlob` / `openBlobInTab` (`@clinic/ui/download`), which revoke the object
 *     URL after a real delay; `revokeObjectURL` is allowed only where an object URL is the *source* of an image shown on screen
 *     (and in `printPdf`, which owns its own 60 s frame).
 *  3. No export fails silently. The broad half: a file that calls `saveBlob(`, `printBlob(`, `printPdf(`, `buildXlsx(` or `openBlobInTab(` carries a
 *     `catch`, or says below who has it. The half that #1185 needed: a **print** may not be handed to a discarded promise (`void printBlob(...)`), may not
 *     be left floating (called without `await`, `return` or `.catch`), and the call itself has to sit in a `try` whose `catch` follows it - not a `catch`
 *     somewhere else in the same file. The preview dialog's discarded print passed the old rule on both counts: `printBlob(` was not in the list, and an
 *     unrelated `catch` in that file satisfied it.
 */
const srcDir = path.resolve(__dirname, '..');

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'test' ? [] : walk(full);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : [];
  });

const rel = (file: string) => path.relative(srcDir, file).split(path.sep).join('/');

/**
 * Comments blanked, so a mention of a call in prose is not a call site and a `{` in prose cannot move the brace scan. The newlines stay, so every index in
 * this text is the same index in the file - which is what lets the rules below be anchored on it.
 */
const withoutComments = (text: string): string =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
    // The match's own length, not the source's: the callback's last argument is the whole file.
    .replace(/(^|[^:])\/\/[^\n]*/g, (match, lead: string) => lead + ' '.repeat(match.length - lead.length));

const files = walk(srcDir).map((file) => {
  const text = fs.readFileSync(file, 'utf8');
  return { file: rel(file), text, code: withoutComments(text) };
});

/** `revokeObjectURL` allow-list: path -> why it is not a download. */
const REVOKE_ALLOWED: Record<string, string> = {
  'components/derm/usePhotoUrl.ts': 'image source: a lesion photo shown in an <img>, released when the component unmounts',
  'components/documents/DocumentViewer.tsx': 'image / PDF preview source, released on close',
  'components/imageStore.ts': 'image source cache (patient photos), released on eviction',
  'layout/logoStore.ts': 'image source cache (clinic logo), released on eviction',
  'components/PhotoPicker.tsx': 'preview source of the file just picked, released when it changes',
  'components/billing/reportHeaders.ts': 'printPdf: the hidden print frame keeps its PDF URL for 60 s, then releases it',
  'components/visit-documents/WordingCard.tsx': 'PDF preview iframe source, released when the preview changes or the component unmounts',
};

/**
 * Files that call an export helper without a `try` of their own: path -> who handles the failure instead. A helper that returns its promise is not a
 * hole - the caller decides - and `act()` in the visits row catches everything its callbacks throw, including a print.
 */
const EXPORT_HANDS_OFF: Record<string, string> = {
  'components/billing/reportHeaders.ts': 'printPdf hands printBlob\'s failure to its caller by design: it is the seam every print goes through',
  'components/billing/cashCountSlipPdf.ts': 'returns printPdf(...) to its caller, which catches and shows the error',
  'components/prescriptions/print.ts': 'the print helper returns its promise; the panel and the visits row catch it',
  'components/visit-documents/print.ts': 'the print helpers return their promises; every caller catches and shows the error',
  'components/appointments/useTodayActions.tsx': 'every print runs inside act(), which catches and shows printFailureKey',
  'components/documents/documents.ts': 'downloadDocument only saves the file; both callers (PatientDocumentsSection, DocumentViewer) catch and show the error',
  'components/exchange/buildXlsx.ts': 'builds the workbook and saves it; both callers (ExportMenu, AdminClinicalExport) catch and show the error',
  'components/patient-import/template.ts': 'builds the template from the loaded columns; PatientImport wraps every call in saveTemplate (error toast)',
  'pages/PerioExam.tsx': 'the stability report is a promise chain that ends in .catch; the save runs inside its .then, so a throw rejects the chain',
};

/** Files that call an export helper without a `catch` of their own: path -> who handles the failure instead. */
const NO_CATCH_ALLOWED: Record<string, string> = {
  'components/documents/documents.ts': 'downloadDocument only saves the file; both callers (PatientDocumentsSection, DocumentViewer) catch and show the error',
  'components/exchange/buildXlsx.ts': 'builds the workbook and saves it; both callers (ExportMenu, AdminClinicalExport) catch and show the error',
  'components/patient-import/template.ts': 'builds the template from the loaded columns; PatientImport wraps every call in saveTemplate (error toast)',
};

/** The export helpers whose failure a person would otherwise never see. */
const EXPORT_CALL = /\b(saveBlob|printBlob|printPdf|buildXlsx|openBlobInTab)\s*\(/g;

/**
 * The helpers that answer with a promise, whose rejection a person would otherwise never see. `saveBlob` and `openBlobInTab` are not among them:
 * they hand the bytes to the browser and return nothing (`packages/ui/src/download.ts`), so what they can do is throw, and the `try` rule below is
 * what covers that. #1188's scan reported eighteen `saveBlob` calls as unawaited; the calls were fine, the rule was modelling the wrong thing.
 */
const PROMISE_CALL = /\b(printBlob|printPdf|buildXlsx|buildXlsxFromCsv)\s*\(/g;

/** Every call site of a promise helper, by the index of its name - the index is what the scans below are anchored on. */
const promiseSites = (text: string): { name: string; index: number }[] => {
  const found: { name: string; index: number }[] = [];
  for (const match of text.matchAll(PROMISE_CALL)) found.push({ name: match[1], index: match.index ?? 0 });
  return found;
};

/** Every call site of one of them, by the index of its name - the index is what the try scan below is anchored on. */
const callSites = (text: string): { name: string; index: number }[] => {
  const found: { name: string; index: number }[] = [];
  for (const match of text.matchAll(EXPORT_CALL)) found.push({ name: match[1], index: match.index ?? 0 });
  return found;
};

/** The index just past the `}` that closes the block opened at `open`, or -1 when the braces do not balance. */
const closingBrace = (text: string, open: number): number => {
  let depth = 0;
  for (let cursor = open; cursor < text.length; cursor += 1) {
    if (text[cursor] === '{') depth += 1;
    else if (text[cursor] === '}') {
      depth -= 1;
      if (depth === 0) return cursor + 1;
    }
  }
  return -1;
};

/** Every `try { ... } catch` block, as the range between its braces. A `try` with only a `finally` handles nothing and is not a range. */
const handledTryRanges = (text: string): Array<[number, number]> => {
  const ranges: Array<[number, number]> = [];
  for (const match of text.matchAll(/\btry\s*\{/g)) {
    const open = (match.index ?? 0) + match[0].length - 1;
    const close = closingBrace(text, open);
    if (close === -1) continue;
    if (/^catch\b/.test(text.slice(close).replace(/^\s+/, ''))) ranges.push([open, close]);
  }
  return ranges;
};

/**
 * Whether the call at `index` sits inside a `try` whose `catch` follows it. A `catch` elsewhere in the file is not a handler: that is the hole #1185 went
 * through, where the preview dialog's discarded print passed because the same file caught something else entirely.
 */
const insideHandledTry = (text: string, index: number): boolean =>
  handledTryRanges(text).some(([open, close]) => index > open && index < close);

/**
 * Whether the call's promise reaches a handler: awaited, returned, or followed by `.catch` / `.then`.
 *
 * Assigning it is not handling it - `const pending = printBlob(...)` and then nothing is the abandoned promise this rule exists to catch - so the test
 * is on the two keywords, not on `=`. A call that is deliberately handed to someone else says so in `PRINT_HANDS_OFF`, with its reason.
 */
const promiseHandled = (text: string, index: number, name: string): boolean => {
  const before = text.slice(Math.max(0, index - 40), index);
  if (/\bvoid\s*$/.test(before)) return false;
  if (/(await|return)\s*$/.test(before)) return true;
  // `.catch` / `.then` sits after the call's own closing paren, not after its first argument.
  const open = index + name.length;
  let depth = 0;
  for (let cursor = open; cursor < text.length; cursor += 1) {
    if (text[cursor] === '(') depth += 1;
    else if (text[cursor] === ')') {
      depth -= 1;
      if (depth === 0) {
        // The chain that follows, up to the end of the statement: a `.then` with no `.catch` after it is still a rejection nobody reads.
        const chain = text.slice(cursor + 1).split(';')[0];
        return /\.catch\s*\(/.test(chain);
      }
    }
  }
  return false;
};

describe('export plumbing (062)', () => {
  it('scans the application source', () => {
    expect(files.length).toBeGreaterThan(100);
  });

  it('never prints the application page with window.print()', () => {
    const offenders = files.filter((f) => /\bwindow\.print\(/.test(f.text)).map((f) => f.file);
    expect(offenders).toEqual([]);
  });

  it('revokes object URLs only where an object URL is an image source or the print frame', () => {
    const offenders = files.filter((f) => /\brevokeObjectURL\b/.test(f.text) && !(f.file in REVOKE_ALLOWED)).map((f) => f.file);
    expect(offenders).toEqual([]);
  });

  it('keeps every revoke allow-list entry real (a stale entry is a hole)', () => {
    const present = new Set(files.filter((f) => /\brevokeObjectURL\b/.test(f.text)).map((f) => f.file));
    expect(Object.keys(REVOKE_ALLOWED).filter((entry) => !present.has(entry))).toEqual([]);
  });

  it('has no private download link (an <a download> clicked outside the kit helper)', () => {
    const offenders = files.filter((f) => /\.download\s*=/.test(f.text)).map((f) => f.file);
    expect(offenders).toEqual([]);
  });

  it('reads an assigned print as unhandled, and an awaited one as handled', () => {
    // The rule's own meaning, pinned: `const pending = printBlob(...)` is the abandoned promise it exists to catch, `await` and `return` are not.
    const cases: Array<[string, boolean]> = [
      ['async function f() {\n  const pending = printBlob(blob);\n}\n', false],
      ['async function f() {\n  void printBlob(blob);\n}\n', false],
      ['async function f() {\n  printBlob(blob);\n}\n', false],
      ['async function f() {\n  await printBlob(blob);\n}\n', true],
      ['function f() {\n  return printBlob(blob);\n}\n', true],
      ['function f() {\n  printBlob(blob).catch(report);\n}\n', true],
      // A call whose arguments contain another call: the chain hangs off the outer closing paren, not the inner one.
      ['function f() {\n  printPdf(() => buildPdfBlob()).catch(report);\n}\n', true],
      // A chain broken over lines, which is how the longer ones are written.
      ['function f() {\n  printPdf(build)\n    .then(after)\n    .catch(report);\n}\n', true],
      // The same shape with no handler at the end of it.
      ['function f() {\n  printPdf(build)\n    .then(after);\n}\n', false],
      ['function f() {\n  printPdf(() => buildPdfBlob());\n}\n', false],
    ];
    for (const [code, handled] of cases) {
      const [site] = promiseSites(code);
      expect(promiseHandled(code, site.index, site.name), code).toBe(handled);
    }
  });

  it('handles a failure in every file that saves, prints or builds an export', () => {
    // The broad net, unchanged in shape and now including `printBlob(`: a file that calls an export helper carries a `catch`, or says below who has it.
    const call = /\b(saveBlob|printBlob|printPdf|buildXlsx|openBlobInTab)\s*\(/;
    const offenders = files.filter((f) => call.test(f.code) && !/\bcatch\b/.test(f.code) && !(f.file in NO_CATCH_ALLOWED)).map((f) => f.file);
    expect(offenders).toEqual([]);
  });

  it('never discards the promise of a print', () => {
    // `void printBlob(...)` is how #1185 reached the owner: the failure had nowhere to go, and the dialog had already closed.
    const offenders = files.filter((f) => promiseSites(f.code).some((site) => /\bvoid\s*$/.test(f.code.slice(Math.max(0, site.index - 40), site.index)))).map((f) => f.file);
    expect(offenders).toEqual([]);
  });

  it('leaves no print promise floating', () => {
    // An unawaited print is a rejection nobody sees: the button does nothing and no message says why.
    const offenders = files.filter((f) => promiseSites(f.code).some((site) => !promiseHandled(f.code, site.index, site.name))).map((f) => f.file);
    expect(offenders).toEqual([]);
  });

  it('handles an export failure at the call, not somewhere else in the file', () => {
    const offenders = files
      .filter((f) => !(f.file in EXPORT_HANDS_OFF) && callSites(f.code).some((site) => !insideHandledTry(f.code, site.index)))
      .map((f) => f.file);
    expect(offenders).toEqual([]);
  });

  it('keeps every hands-off entry real', () => {
    const present = new Set(files.filter((f) => callSites(f.code).some((site) => !insideHandledTry(f.code, site.index))).map((f) => f.file));
    expect(Object.keys(EXPORT_HANDS_OFF).filter((entry) => !present.has(entry))).toEqual([]);
  });

  it('keeps every no-catch allow-list entry real', () => {
    const present = new Set(files.filter((f) => callSites(f.code).some((site) => !insideHandledTry(f.code, site.index))).map((f) => f.file));
    expect(Object.keys(NO_CATCH_ALLOWED).filter((entry) => !present.has(entry))).toEqual([]);
  });
});
