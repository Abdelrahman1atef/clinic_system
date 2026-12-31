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
 * Files that call an export helper without a `try` of their own: path -> why, and the callers that do catch it. A helper that returns its promise is not
 * a hole - the caller decides - and `act()` in the visits row catches everything its callbacks throw, including a print.
 *
 * Every entry names its handlers and each one is checked below: the file exists, it calls that helper, and the mechanism really catches there. An entry
 * that names a caller which has stopped catching fails the rule - the first version of this list only proved the entry was still needed, which is the
 * same shape of hole as `=` counting as handling.
 */
interface HandOff {
  reason: string;
  /**
   * Who handles the failure instead, named by file and call. `handed-to-caller` is for a site inside a function that is not exported itself: the named
   * `call` is invoked by `via`, and `via` is one of the calls named here, so the failure reaches the caller that catches.
   */
  handledBy: Array<{ file: string; call: string; how: 'try' | 'chain' | 'wrapper' | 'handed-to-caller'; wrapper?: string; via?: string }>;
}

const EXPORT_HANDS_OFF: Record<string, HandOff> = {
  'components/billing/reportHeaders.ts': {
    reason: "printPdf hands printBlob's failure to its caller by design: it is the seam every print goes through",
    handledBy: [
      { file: 'components/printing/PrintPreviewDialog.tsx', call: 'printBlob', how: 'try' },
      { file: 'components/appointments/useTodayActions.tsx', call: 'printPdf', how: 'wrapper', wrapper: 'act' },
    ],
  },
  'components/billing/cashCountSlipPdf.ts': {
    reason: 'returns printPdf(...) to its caller, which catches and shows the error',
    handledBy: [
      { file: 'components/billing/CashCountDialog.tsx', call: 'printCashCountSlip', how: 'try' },
      { file: 'components/billing/CashCountDetailDialog.tsx', call: 'printCashCountSlip', how: 'try' },
    ],
  },
  'components/prescriptions/print.ts': {
    reason: 'the print helper returns its promise; the panel and the visits row catch it',
    handledBy: [
      { file: 'components/prescriptions/PrescriptionEditor.tsx', call: 'printPrescription', how: 'try' },
      { file: 'components/appointments/useTodayActions.tsx', call: 'printPrescription', how: 'wrapper', wrapper: 'act' },
    ],
  },
  'components/visit-documents/print.ts': {
    reason: 'the print helpers return their promises; every caller catches and shows the error',
    handledBy: [
      { file: 'components/visit-documents/MedicalReportDialog.tsx', call: 'downloadMedicalRest', how: 'try' },
      { file: 'components/visit-documents/MedicalReportList.tsx', call: 'printMedicalReport', how: 'try' },
      { file: 'components/visit-documents/ReviewNoticeDialog.tsx', call: 'printReviewNotice', how: 'try' },
      { file: 'components/visit-documents/ReviewNoticeDialog.tsx', call: 'downloadReviewNotice', how: 'try' },
      { file: 'components/visit-documents/DetailedReportDialog.tsx', call: 'printDetailedReport', how: 'try' },
    ],
  },
  'components/appointments/useTodayActions.tsx': {
    reason: 'every print runs inside act(), which catches and shows printFailureKey',
    handledBy: [
      { file: 'components/appointments/useTodayActions.tsx', call: 'printPdf', how: 'wrapper', wrapper: 'act' },
      { file: 'components/appointments/useTodayActions.tsx', call: 'printReceipt', how: 'wrapper', wrapper: 'act' },
    ],
  },
  'components/documents/documents.ts': {
    reason: 'downloadDocument only saves the file; both callers catch and show the error',
    handledBy: [
      { file: 'components/documents/PatientDocumentsSection.tsx', call: 'downloadDocument', how: 'try' },
      { file: 'components/documents/DocumentViewer.tsx', call: 'downloadDocument', how: 'try' },
    ],
  },
  'components/exchange/buildXlsx.ts': {
    reason: 'builds the workbook and saves it; its callers catch and show the error',
    handledBy: [
      { file: 'components/exchange/ExportMenu.tsx', call: 'buildXlsx', how: 'try' },
      { file: 'pages/AdminClinicalExport.tsx', call: 'buildXlsx', how: 'try' },
      // The save runs in a local `save`, awaited by `buildXlsx`, whose callers are the two above.
      { file: 'components/exchange/buildXlsx.ts', call: 'save', how: 'handed-to-caller', via: 'buildXlsx' },
    ],
  },
  'components/patient-import/template.ts': {
    reason: 'builds the template from the loaded columns; PatientImport wraps every call in saveTemplate (error toast)',
    handledBy: [
      { file: 'pages/PatientImport.tsx', call: 'downloadXlsxTemplate', how: 'wrapper', wrapper: 'saveTemplate' },
      { file: 'pages/PatientImport.tsx', call: 'downloadCsvTemplate', how: 'wrapper', wrapper: 'saveTemplate' },
    ],
  },
  'pages/PerioExam.tsx': {
    reason: 'the stability report is a promise chain that ends in .catch; the save runs inside its .then, so a throw rejects the chain',
    handledBy: [{ file: 'pages/PerioExam.tsx', call: 'saveBlob', how: 'chain' }],
  },
};

/** Files that call an export helper without a `catch` of their own: path -> who handles the failure instead. */
const NO_CATCH_ALLOWED: Record<string, string> = {
  'components/documents/documents.ts': 'downloadDocument only saves the file; both callers (PatientDocumentsSection, DocumentViewer) catch and show the error',
  'components/exchange/buildXlsx.ts': 'builds the workbook and saves it; both callers (ExportMenu, AdminClinicalExport) catch and show the error',
  'components/patient-import/template.ts': 'builds the template from the loaded columns; PatientImport wraps every call in saveTemplate (error toast)',
};

/** The export helpers whose failure a person would otherwise never see. */
const EXPORT_CALL = /\b(saveBlob|printBlob|printPdf|buildXlsx|buildXlsxFromCsv|openBlobInTab)\s*\(/g;

/**
 * The helpers that answer with a promise, whose rejection a person would otherwise never see. `saveBlob` and `openBlobInTab` are not among them:
 * they hand the bytes to the browser and return nothing (`packages/ui/src/download.ts`), so what they can do is throw, and the `try` rule below is
 * what covers that. #1188's scan reported eighteen `saveBlob` calls as unawaited; the calls were fine, the rule was modelling the wrong thing.
 */
const PROMISE_NAMES = ['printBlob', 'printPdf', 'buildXlsx', 'buildXlsxFromCsv'];

/** Every call site of a promise helper, by the index of its name - the index is what the scans below are anchored on. */
const promiseSites = (text: string): { name: string; index: number }[] =>
  callSites(text).filter((site) => PROMISE_NAMES.includes(site.name));

/**
 * A helper chosen by a conditional and called - `await (action === 'print' ? printReviewNotice : downloadReviewNotice)(notice, patientId)`. The name is
 * not followed by `(`, so the pattern above cannot see it, and a call the scan cannot see is a call the rule cannot judge (#1188 review).
 */
const conditionalSites = (text: string): { name: string; index: number }[] => {
  const found: { name: string; index: number }[] = [];
  for (const name of ['saveBlob', 'printBlob', 'printPdf', 'buildXlsx', 'buildXlsxFromCsv', 'openBlobInTab']) {
    for (const match of text.matchAll(new RegExp(`\\b${name}\\b`, 'g'))) {
      const index = match.index ?? 0;
      const after = text.slice(index + name.length);
      if (/^\s*\(/.test(after)) continue; // an ordinary call, already found
      const before = text.slice(0, index);
      // Either arm: `?` sits just before the first arm, `:` before the last, so both are read.
      if (/^\s*:\s*[\w.]+\s*\)\s*\(/.test(after) || (/[?:]\s*$/.test(before) && /^\s*\)\s*\(/.test(after))) found.push({ name, index });
    }
  }
  return found;
};

/** Every call site of one of them, by the index of its name - the index is what the scans below are anchored on. */
const callSites = (text: string): { name: string; index: number }[] => {
  const found: { name: string; index: number }[] = [];
  for (const match of text.matchAll(EXPORT_CALL)) found.push({ name: match[1], index: match.index ?? 0 });
  return [...found, ...conditionalSites(text)].sort((a, b) => a.index - b.index);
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
/** The function a site sits in: the nearest definition above it, which is where the helper is really called. */
const ownerOf = (text: string, index: number): string | null => {
  let owner: string | null = null;
  const definition = /^\s*(?:export\s+)?(?:default\s+)?(?:(?:const|let)\s+(\w+)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:function\b|\((?!\s*await))|(?:async\s+)?function\s+(\w+)\s*\()/gm;
  for (const match of text.matchAll(definition)) {
    if ((match.index ?? 0) > index) break;
    owner = match[1] ?? match[2];
  }
  return owner;
};

/** A site inside a function that is not exported itself: the named call is invoked by `via`, which the entry names and proves. */
const handedToCaller = (text: string, call: string, via: string): boolean =>
  [...text.matchAll(new RegExp(`\\b${call}\\s*\\(`, 'g'))].some((match) => ownerOf(text, match.index ?? 0) === via);

/**
 * Every export call site in an exempted file that no entry names. The exemption is per file; the proof is per named call, so a site the entry does not
 * name is excused without being proven - which is what this direction catches.
 */
const unnamedSites = (code: string, entry: HandOff): string[] => {
  const problems: string[] = [];
  for (const site of callSites(code)) {
    const owner = ownerOf(code, site.index);
    const named = entry.handledBy.some(
      (row) =>
        (owner !== null && row.call === owner) ||
        (row.call === site.name &&
          (row.how === 'try'
            ? insideHandledTry(code, site.index)
            : row.how === 'chain'
              ? chainHandled(code, site.index, site.name)
              : row.how === 'wrapper'
                ? wrappedCall(code, site.index, row.wrapper ?? '')
                : false)),
    );
    if (!named) problems.push(`line ${code.slice(0, site.index).split('\n').length}: ${site.name} in ${owner ?? 'the module'}`);
  }
  return problems;
};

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
/** The index just past the `)` that closes the paren opened at `open`, or -1 when they do not balance. */
const closingParen = (text: string, open: number): number => {
  let depth = 0;
  for (let cursor = open; cursor < text.length; cursor += 1) {
    if (text[cursor] === '(') depth += 1;
    else if (text[cursor] === ')') {
      depth -= 1;
      if (depth === 0) return cursor + 1;
    }
  }
  return -1;
};

/** Every occurrence of a name, for the hand-off check, which names callers the export-helper pattern knows nothing about. */
const namedSites = (text: string, name: string): { name: string; index: number }[] => {
  const found: { name: string; index: number }[] = [];
  for (const match of text.matchAll(new RegExp(`\\b${name}\\b`, 'g'))) found.push({ name, index: match.index ?? 0 });
  return found;
};

/**
 * Whether the call's statement ends in `.catch`, directly or through the `.then` that encloses it - a `.then` with nothing after it is a rejection
 * nobody reads.
 */
const chainHandled = (text: string, index: number, name: string): boolean => {
  const end = closingParen(text, index + name.length);
  if (end !== -1 && /\.catch\s*\(/.test(text.slice(end).split(';')[0])) return true;
  for (const match of text.matchAll(/\.then\s*\(/g)) {
    const open = (match.index ?? 0) + match[0].length - 1;
    const close = closingParen(text, open);
    if (close !== -1 && index > open && index < close && /\.catch\s*\(/.test(text.slice(close).split(';')[0])) return true;
  }
  return false;
};

/**
 * Whether the call is made inside a wrapper that catches - `act('visit_ticket', async () => printPdf(...))` in the visits row, `saveTemplate(() =>
 * downloadXlsxTemplate(...))` in the import screen. The wrapper's own `try` is what catches, so the file has to hold one.
 */
/**
 * The body of a wrapper defined in this file (`const w = ... => { ... }`, `function w(...) { ... }`), or -1 when it is not defined here.
 */
const wrapperBody = (text: string, wrapper: string): [number, number] | null => {
  const definition = new RegExp(`(?:(?:const|let|var)\\s+${wrapper}\\s*(?::[^=]+)?=|function\\s+${wrapper}\\s*\\()`).exec(text);
  if (!definition) return null;
  const open = text.indexOf('{', (definition.index ?? 0) + definition[0].length);
  if (open === -1) return null;
  const close = closingBrace(text, open);
  return close === -1 ? null : [open, close];
};

/**
 * Whether the wrapper is what catches the call. Two shapes count: a `try` inside the wrapper's own arguments at the call site, or - when the wrapper is
 * defined in the same file - a handled `try` in its body around the work it runs. A `try` anywhere else in the file proves nothing about this call.
 */
const wrappedCall = (text: string, index: number, wrapper: string): boolean => {
  const body = wrapperBody(text, wrapper);
  for (const match of text.matchAll(new RegExp(`\\b${wrapper}\\s*\\(`, 'g'))) {
    const open = (match.index ?? 0) + match[0].length - 1;
    const close = closingParen(text, open);
    if (close === -1 || index <= open || index >= close) continue;
    const inline = handledTryRanges(text).some(([tryOpen, tryClose]) => tryOpen > open && tryClose < close && index > tryOpen && index < tryClose);
    if (inline) return true;
    if (body) {
      const inWrapper = handledTryRanges(text).some(
        ([tryOpen, tryClose]) => tryOpen > body[0] && tryClose < body[1] && /\w+\s*\(/.test(text.slice(tryOpen, tryClose)),
      );
      if (inWrapper) return true;
    }
  }
  return false;
};

const promiseHandled = (text: string, index: number, name: string): boolean => {
  const start = Math.max(text.lastIndexOf(';', index), text.lastIndexOf('{', index), text.lastIndexOf('}', index)) + 1;
  const before = text.slice(start, index);
  // The keyword has to reach this call, so nothing but a conditional wrapper may sit between them.
  const lead = before.match(/(?:^|[^.\w])(void|await|return)\s*([\w.$()?:, ]*)$/);
  if (lead) {
    if (lead[1] === 'void') return false;
    const between = lead[2].trim();
    return between === '' || /[?:]$/.test(between);
  }
  return chainHandled(text, index, name);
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

  it('sees the `:` arm of a conditional, which a discarded call hides in', () => {
    // A snippet cannot prove this by expectation: a call the scan never finds looks handled. So check the scan itself.
    const discarded = 'function f(a) {\n  (a ? other : printBlob)(blob);\n}\n';
    expect(conditionalSites(discarded).map((site) => site.name)).toEqual(['printBlob']);
    const site = conditionalSites(discarded)[0];
    expect(promiseHandled(discarded, site.index, site.name)).toBe(false);
    const awaited = 'async function f(a) {\n  await (a ? other : printBlob)(blob);\n}\n';
    expect(promiseHandled(awaited, conditionalSites(awaited)[0].index, 'printBlob')).toBe(true);
  });

  it('requires the wrapper itself to catch, not another function in the same file', () => {
    // The hole this closes: a wrapper entry used to pass on any handled `try` in the file, so a `try` that moved out of the wrapper kept it green.
    const elsewhere =
      'const act = async (fn) => {\n  await fn();\n};\nfunction other() {\n  try {\n    x();\n  } catch {\n    y();\n  }\n}\nact(() => printPdf(b));\n';
    expect(wrappedCall(elsewhere, elsewhere.indexOf('printPdf'), 'act')).toBe(false);
    const inBody =
      'const act = async (fn) => {\n  try {\n    await fn();\n  } catch (err) {\n    show(err);\n  }\n};\nact(() => printPdf(b));\n';
    expect(wrappedCall(inBody, inBody.indexOf('printPdf'), 'act')).toBe(true);
    const atCallSite = 'act(() => {\n  try {\n    printPdf(b);\n  } catch (err) {\n    show(err);\n  }\n});\n';
    expect(wrappedCall(atCallSite, atCallSite.indexOf('printPdf'), 'act')).toBe(true);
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
      // Chosen by a conditional and called: the name is not followed by `(`, and the rule still has to see it.
      ['async function f(a) {\n  await (a ? printPdf : printBlob)(build);\n}\n', true],
      ['function f(a) {\n  (a ? printPdf : printBlob)(build);\n}\n', false],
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

  it('proves every hands-off entry: the named caller exists, calls the helper, and catches there', () => {
    const problems: string[] = [];
    for (const [exempt, entry] of Object.entries(EXPORT_HANDS_OFF)) {
      for (const { file, call, how, wrapper, via } of entry.handledBy) {
        const caller = files.find((f) => f.file === file);
        if (!caller) {
          problems.push(`${exempt}: ${file} does not exist`);
          continue;
        }
        if (how === 'handed-to-caller') {
          // The named call is not a caller of anything: it runs inside `via`, and `via` is one of the calls this entry names.
          if (via === undefined || !entry.handledBy.some((row) => row.call === via)) problems.push(`${exempt}: ${call} is handed to ${via ?? 'nothing named'}, which the entry does not name`);
          else if (!handedToCaller(caller.code, call, via)) problems.push(`${exempt}: ${via} does not call ${call} in ${file}`);
          continue;
        }
        const sites = namedSites(caller.code, call);
        if (sites.length === 0) {
          problems.push(`${exempt}: ${file} does not call ${call}`);
          continue;
        }
        const caught = sites.some((site) =>
          how === 'try'
            ? insideHandledTry(caller.code, site.index)
            : how === 'chain'
              ? chainHandled(caller.code, site.index, site.name)
              : wrappedCall(caller.code, site.index, wrapper ?? ''),
        );
        if (!caught) problems.push(`${exempt}: ${file} does not catch ${call} (${how}${wrapper === undefined ? '' : ` via ${wrapper}`})`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('names every export call site in an exempted file (an exemption may not excuse a call it does not name)', () => {
    const problems: string[] = [];
    for (const [exempt, entry] of Object.entries(EXPORT_HANDS_OFF)) {
      const file = files.find((f) => f.file === exempt);
      if (!file) {
        problems.push(`${exempt}: file does not exist`);
        continue;
      }
      for (const site of unnamedSites(file.code, entry)) problems.push(`${exempt} ${site}`);
    }
    expect(problems).toEqual([]);
  });

  it('fails on an exempted file whose call no entry names', () => {
    // This case has to fail on the shape it exists to catch, or it is the same hole it was written to close.
    const code =
      'export const downloadOne = async () => {\n  saveBlob(await build(), "a.pdf");\n};\nexport const downloadTwo = async () => {\n  saveBlob(await build(), "b.pdf");\n};\n';
    const oneNamed: HandOff = { reason: 'x', handledBy: [{ file: 'a.tsx', call: 'downloadOne', how: 'try' }] };
    expect(unnamedSites(code, oneNamed)).toHaveLength(1);
    expect(unnamedSites(code, oneNamed)[0]).toContain('downloadTwo');
    const bothNamed: HandOff = { ...oneNamed, handledBy: [...oneNamed.handledBy, { file: 'a.tsx', call: 'downloadTwo', how: 'try' }] };
    expect(unnamedSites(code, bothNamed)).toEqual([]);
    // And a file-level exemption is not a pass: the entry naming neither export leaves both sites unnamed.
    expect(unnamedSites(code, { reason: 'x', handledBy: [] })).toHaveLength(2);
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
