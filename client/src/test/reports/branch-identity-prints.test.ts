import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

/**
 * #1196 slice 1: the branch record and the resolver ship; no print path is rewired. The proof that a branch whose five new columns are null prints
 * exactly what it prints today is that nothing printed reads them yet - and that the two paths that already read the branch still read the same
 * fields, with the same fallbacks, so a blank branch address keeps printing the organisation's address.
 *
 * Slice 2 moves the documents onto the resolver. When it does, this file changes with it, deliberately.
 */
const srcDir = path.join(__dirname, '../../../src');
const NEW_FIELDS = ['address_ar', 'license_number', 'tax_id', 'payment_instructions', 'payment_instructions_ar'];

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return walk(full);
    return /\.tsx?$/.test(entry.name) && !full.includes(`${path.sep}test${path.sep}`) ? [full] : [];
  });

const read = (relative: string) => fs.readFileSync(path.join(srcDir, relative), 'utf8');

describe('#1196 the five new branch fields change no printed document yet', () => {
  it('is read by no report builder or billing header', () => {
    const offenders = walk(path.join(srcDir, 'reports'))
      .concat(walk(path.join(srcDir, 'components', 'billing')))
      // From a *branch*: the organisation's own licence and tax id have been printed for a long time and stay printed.
      .filter((file) => NEW_FIELDS.some((field) => new RegExp(`branch\\??\\.${field}\\b`).test(fs.readFileSync(file, 'utf8'))))
      .map((file) => path.relative(srcDir, file));
    expect(offenders).toEqual([]);
  });

  it('keeps the two paths that already read the branch on the same fields and fallbacks', () => {
    // A blank branch address prints the organisation's address, exactly as today: the prescription line drops a blank address and the visit
    // document's letterhead falls back to the clinic's phone (`??` falls back on null and undefined only, never on '').
    //
    // That fallback is the one behaviour this PR does change: a cleared branch phone now clears to NULL and the clinic's phone prints. Before, the
    // screen could not clear it at all - it sent `undefined` and `pick` dropped it, so the old number stayed and kept printing - and an API caller who
    // sent an empty string produced a letterhead with no phone line at all. Messaging has always resolved it this way
    // (`message.render.ts`: the branch phone when it is not blank, otherwise the organisation's), so the documents now follow a rule the product
    // already applies elsewhere; no messaging behaviour changes. Pinned by the city/phone case in AdminBranchSettings.test.tsx.
    const prescription = read('reports/PrescriptionReport.tsx');
    expect(prescription).toMatch(/\[name\(branch\.name, branch\.name_ar\), branch\.address, branch\.city, branch\.phone\]\.filter\(Boolean\)\.join/);
    const letterhead = read('reports/visitDocumentParts.tsx');
    expect(letterhead).toMatch(/\[branch\?\.address, branch\?\.city\]\.filter\(Boolean\)\.join/);
    expect(letterhead).toMatch(/branch\?\.phone \?\? clinic\.phone/);
  });
});
