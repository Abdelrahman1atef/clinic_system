import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * 062 (FR-005, FR-050, FR-051): the export plumbing is guarded by three rules.
 *  1. The application page is never printed - every print goes through a built PDF (`printPdf`), so `window.print(` is refused.
 *  2. A generated file leaves the app through the kit's `saveBlob` / `openBlobInTab` (`@clinic/ui/download`), which revoke the object
 *     URL after a real delay; `revokeObjectURL` is allowed only where an object URL is the *source* of an image shown on screen
 *     (and in `printPdf`, which owns its own 60 s frame).
 *  3. No export fails silently: a file that calls `saveBlob(`, `printPdf(`, `buildXlsx(` or `openBlobInTab(` must handle a failure (`catch`).
 */
const srcDir = path.resolve(__dirname, '..');

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'test' ? [] : walk(full);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : [];
  });

const rel = (file: string) => path.relative(srcDir, file).split(path.sep).join('/');
const files = walk(srcDir).map((file) => ({ file: rel(file), text: fs.readFileSync(file, 'utf8') }));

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

/** Files that call an export helper without a `catch` of their own: path -> who handles the failure instead. */
const NO_CATCH_ALLOWED: Record<string, string> = {
  'components/documents/documents.ts': 'downloadDocument only saves the file; both callers (PatientDocumentsSection, DocumentViewer) catch and show the error',
  'components/exchange/buildXlsx.ts': 'builds the workbook and saves it; both callers (ExportMenu, AdminClinicalExport) catch and show the error',
  'components/patient-import/template.ts': 'builds the template from the loaded columns; PatientImport wraps every call in saveTemplate (error toast)',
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

  it('handles a failure in every file that saves, prints or builds an export', () => {
    const calls = /\b(saveBlob|printPdf|buildXlsx|openBlobInTab)\(/;
    const offenders = files.filter((f) => calls.test(f.text) && !/\bcatch\b/.test(f.text) && !(f.file in NO_CATCH_ALLOWED)).map((f) => f.file);
    expect(offenders).toEqual([]);
  });

  it('keeps every no-catch allow-list entry real', () => {
    const calls = /\b(saveBlob|printPdf|buildXlsx|openBlobInTab)\(/;
    const present = new Set(files.filter((f) => calls.test(f.text) && !/\bcatch\b/.test(f.text)).map((f) => f.file));
    expect(Object.keys(NO_CATCH_ALLOWED).filter((entry) => !present.has(entry))).toEqual([]);
  });
});
