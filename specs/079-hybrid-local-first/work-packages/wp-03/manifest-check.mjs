#!/usr/bin/env node
/**
 * WP-03 T061-03: the guard that makes "generated, not retyped" true rather than intended.
 *
 * `manifest-gen.mjs` prints the inventory tables from the repository's own pins, and `manifest.md` carries them
 * as its output. Nothing forced the two to agree: a pin moved in `native-stack.ps1` and the document kept the old
 * digest, with no test to notice. This script closes that: it runs the generator, parses both sides as markdown
 * tables, and fails when a table the generator prints is absent from the document or differs from it.
 *
 * The comparison is exact and in both directions - a row the generator no longer prints is drift too, because a
 * component removed from the payload would otherwise stay in the inventory for ever.
 *
 * Run from anywhere:
 *
 *     node specs/079-hybrid-local-first/work-packages/wp-03/manifest-check.mjs
 *
 * Exit 0 when the document matches the pins, 1 when it does not, and the difference is printed.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const GENERATOR = join(here, 'manifest-gen.mjs');
const DOCUMENT = join(here, 'manifest.md');

/** Markdown tables in a text, keyed by their header line. A table is a header, a separator, then data rows. */
export function parseTables(text) {
  const lines = text.split(/\r?\n/);
  const tables = new Map();
  for (let i = 0; i < lines.length - 1; i += 1) {
    const header = lines[i].trim();
    const separator = lines[i + 1]?.trim() ?? '';
    if (!header.startsWith('|') || !/^\|[\s:|-]+\|$/.test(separator) || !separator.includes('-')) continue;
    const rows = [];
    let j = i + 2;
    while (j < lines.length && lines[j].trim().startsWith('|')) {
      rows.push(lines[j].trim());
      j += 1;
    }
    if (!tables.has(header)) tables.set(header, rows);
    i = j - 1;
  }
  return tables;
}

/** Every difference between the generated tables and the document's, as sentences a reviewer can act on. */
export function compareTables(generated, document) {
  const problems = [];
  for (const [header, rows] of generated) {
    const inDocument = document.get(header);
    if (!inDocument) {
      problems.push(`the document has no table with the header the generator prints: ${header}`);
      continue;
    }
    for (const row of rows) {
      if (!inDocument.includes(row)) problems.push(`the document is missing or has changed this row: ${row}`);
    }
    for (const row of inDocument) {
      if (!rows.includes(row)) problems.push(`the document has a row the pins no longer produce: ${row}`);
    }
  }
  return problems;
}

function main() {
  const generated = execFileSync(process.execPath, [GENERATOR], { encoding: 'utf8' });
  const problems = compareTables(parseTables(generated), parseTables(readFileSync(DOCUMENT, 'utf8')));
  if (problems.length === 0) {
    console.log('manifest.md matches the pins: every table the generator prints is in the document, and nothing else is.');
    return 0;
  }
  console.error(`manifest.md no longer matches the pins (${problems.length} difference${problems.length === 1 ? '' : 's'}):`);
  for (const problem of problems) console.error(`  - ${problem}`);
  console.error('Regenerate the document with `node specs/079-hybrid-local-first/work-packages/wp-03/manifest-gen.mjs` and paste its tables.');
  return 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main());
