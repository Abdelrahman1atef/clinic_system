#!/usr/bin/env node
// 062 (planner's condition on the `initial` code-splitting group): the first download must never carry the PDF engine, the report builders, three.js or the Excel writer. The group
// (vite.config.ts) merges everything the entry imports statically into a few files; a static import of a lazy library by mistake would silently grow it, so this reads the files of
// the first download (the same set `check-bundle-size.mjs` weighs) and fails when any of them holds a string that only those libraries / reports contain:
//
//   node scripts/check-initial-contents.mjs [--manifest dist/.vite/manifest.json]
//
// Runs after `vite build` (`npm run build:check`).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectInitialFiles } from './check-bundle-size.mjs';

/** What must stay out of the first download: a label and a string that only that code contains. */
export const FORBIDDEN = [
  { name: 'the PDF font engine (fontkit)', marker: 'glyphForCodePoint' },
  { name: 'the PDF renderer (react-pdf)', marker: 'Font family not registered' },
  { name: 'the PDF document writer (pdfkit)', marker: 'PDFDocument' },
  { name: 'the report builders (page footer)', marker: 'reports.footer.page_of' },
  { name: 'the report builders (invoice)', marker: 'reports.invoice.title' },
  { name: 'three.js', marker: 'WebGLRenderer' },
  { name: 'the Excel writer (write-excel-file)', marker: 'xl/worksheets/sheet' },
];

/** Pure (the reader is injectable): `{ file, name }` for every forbidden string found in a file of the first download. */
export function findForbidden({ manifest, distRoot, readFile = (file) => fs.readFileSync(file, 'utf8') }) {
  const found = [];
  for (const file of [...collectInitialFiles(manifest)].filter((f) => f.endsWith('.js')).sort()) {
    const text = readFile(path.join(distRoot, file));
    for (const { name, marker } of FORBIDDEN) if (text.includes(marker)) found.push({ file, name });
  }
  return found;
}

function main() {
  const idx = process.argv.indexOf('--manifest');
  const manifestPath = idx >= 0 ? process.argv[idx + 1] : path.join('dist', '.vite', 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    console.error(`check-initial-contents: no manifest at ${manifestPath} - run \`vite build\` first.`);
    process.exitCode = 1;
    return;
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const distRoot = path.dirname(path.dirname(path.resolve(manifestPath)));
  const found = findForbidden({ manifest, distRoot });
  const files = [...collectInitialFiles(manifest)].filter((f) => f.endsWith('.js'));
  console.log(`check-initial-contents: ${files.length} first-download script(s) checked against ${FORBIDDEN.length} markers.`);
  for (const { file, name } of found) console.error(`check-initial-contents: ${file} carries ${name} - it must stay a lazy chunk.`);
  if (found.length > 0) process.exitCode = 1;
}

const isMain = (() => {
  try {
    return fileURLToPath(import.meta.url) === path.resolve(process.argv[1] ?? '');
  } catch {
    return false;
  }
})();

if (isMain) main();
