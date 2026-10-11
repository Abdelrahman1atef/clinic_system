#!/usr/bin/env node
/**
 * 026 US5 (T060, quickstart.md §8): generates the two fixture files the patient-import critical-path drill uses —
 * `patients-1000.xlsx` (the mixed file quickstart §8 walks through: ready rows, incomplete ones, refused ones and
 * duplicates) and `patients-1256.csv` (a small Windows-1256-encoded file, for the "wrong encoding" refusal).
 *
 * Run once from the repository root (`node e2e/fixtures/make-import-fixtures.mjs`) and commit the two files it
 * writes next to this script — the e2e suite (Phase 8) reads them as-is, it never regenerates them. Uses the
 * `write-excel-file` package already installed under `client/node_modules` (026 T003) — no package.json of its own
 * yet (Phase 8's T063 adds one for the full Playwright suite).
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientNodeModules = path.resolve(here, '../../client/node_modules');
const { default: writeXlsxFile } = await import(pathToFileURL(path.join(clientNodeModules, 'write-excel-file/node/index.js')));

const HEADER = [
  'First Name', 'Last Name', 'Phone', 'Date of Birth', 'Gender', 'National ID', 'Previous File Number',
].map((value) => ({ value }));

/** quickstart §8.2 mix, padded to 1 000 rows with otherwise-valid, distinct ready rows. */
const buildRows = () => {
  const rows = [];

  // 3 without a date of birth (ready, incomplete).
  for (let i = 1; i <= 3; i++) rows.push(['NoDob', `Row${i}`, `+96650010${String(i).padStart(4, '0')}`, '', 'male', '', `F-NODOB-${i}`]);
  // 1 future date of birth (refused).
  rows.push(['Future', 'Dob', '+966500020001', '2999-01-01', 'male', '', '']);
  // 2 bad phones (refused).
  rows.push(['Bad', 'Phone1', '123', '', '', '', '']);
  rows.push(['Bad', 'Phone2', '45', '', '', '', '']);
  // 2 rows sharing phone + name (the second is an in-file duplicate).
  rows.push(['Shared', 'Contact', '+966500030001', '', '', '', '']);
  rows.push(['Shared', 'Contact', '+966500030001', '', '', '', '']);
  // 1 matching an existing patient's national id (the demo/seed data's national id — see quickstart §8).
  rows.push(['National', 'Match', '+966500040001', '', '', '1112223334', '']);
  // 1 Arabic-only name (refused — an English first/last name is required, §7 rule).
  rows.push(['جون', 'سميث', '+966500050001', '', '', '', '']);
  // 1 `=SUM(A1)` note — kept as plain text, never evaluated (FR-052); otherwise a normal ready row.
  rows.push(['Formula', 'Note', '+966500060001', '1988-03-03', 'female', '', '=SUM(A1)']);

  // Pad to 1 000 rows with distinct, valid, complete ready rows.
  let n = 1;
  while (rows.length < 1000) {
    rows.push([`Patient${n}`, 'Ready', `+9665009${String(n).padStart(5, '0')}`, '1990-01-01', n % 2 ? 'male' : 'female', '', '']);
    n += 1;
  }
  return rows;
};

const toCell = (value) => ({ value, type: String });

const xlsxPath = path.join(here, 'patients-1000.xlsx');
await writeXlsxFile([HEADER, ...buildRows().map((row) => row.map(toCell))], { filePath: xlsxPath });
console.log(`wrote ${xlsxPath}`);

// A small CSV with Windows-1256 bytes (quickstart §8.8's "wrong encoding" refusal): the header line is plain ASCII
// (valid either way); the data line's name cell is single-byte Windows-1256 Arabic (0xC7 ا, 0xE1 ل, 0xE4 م,
// 0xD1 ر, 0xEC ض — the clinic's own export would carry many more such bytes). What the test needs is only that the
// file is *not* valid UTF-8 — `TextDecoder('utf-8', { fatal: true })` must throw on it — which these bytes satisfy
// (a lead byte such as 0xC7 followed by a non-continuation byte is never legal UTF-8).
const ARABIC_NAME_WINDOWS_1256 = Buffer.from([0xc7, 0xe1, 0xe4, 0xd1, 0xec]);
const csvPath = path.join(here, 'patients-1256.csv');
writeFileSync(
  csvPath,
  Buffer.concat([
    Buffer.from('First Name,Last Name,Phone\r\n'),
    ARABIC_NAME_WINDOWS_1256,
    Buffer.from(',Patient,+966500070001'),
  ])
);
console.log(`wrote ${csvPath}`);
