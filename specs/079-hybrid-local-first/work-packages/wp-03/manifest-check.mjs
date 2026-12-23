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

/**
 * Tables the document owns and the generator does not print: the payload's pieces (§1) and what does not ship (§4).
 * They are prose, and they are named here so that a *third* one has to be a deliberate addition rather than a paste
 * that slipped past the comparison - which is what the review of the first version of this guard found.
 */
const PROSE_TABLES = new Set([
  '| Piece | What it is | Where it comes from |',
  '| Component | Where it is | Licence | Why it is out of scope |',
]);

/**
 * Markdown tables in a text, in order. A table is a header, a separator, then data rows.
 *
 * Two tables may share a header - the manifest has two licence histograms, one for the tree that ships and one for
 * the tree that does not - so a table is identified by its header *and its position among that header's tables*.
 * That is also what makes a pasted second copy visible: it is a third table with a header the generator prints twice,
 * where a header-keyed map would have kept the first, skipped the copy, and stayed green.
 */
export function parseTables(text) {
  const lines = text.split(/\r?\n/);
  const tables = [];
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
    tables.push({ header, rows });
    i = j - 1;
  }
  return tables;
}

/** The tables grouped by header, keeping their order within each header. */
function byHeader(tables) {
  const grouped = new Map();
  for (const table of tables) {
    const list = grouped.get(table.header) ?? [];
    list.push(table);
    grouped.set(table.header, list);
  }
  return grouped;
}

/** Every difference between the generated tables and the document's, as sentences a reviewer can act on. */
export function compareTables(generated, document) {
  const problems = [];
  const generatedByHeader = byHeader(generated);
  const documentByHeader = byHeader(document);

  for (const [header, list] of generatedByHeader) {
    const inDocument = documentByHeader.get(header) ?? [];
    if (inDocument.length < list.length) {
      problems.push(`the document has no table with the header the generator prints: ${header}`);
      continue;
    }
    list.forEach((table, index) => {
      const rows = inDocument[index].rows;
      for (const row of table.rows) {
        if (!rows.includes(row)) problems.push(`the document is missing or has changed this row: ${row}`);
      }
      for (const row of rows) {
        if (!table.rows.includes(row)) problems.push(`the document has a row the pins no longer produce: ${row}`);
      }
    });
    if (inDocument.length > list.length) {
      problems.push(
        `the document has ${inDocument.length} tables with the header the generator prints ${list.length} time(s), so a stale copy can sit beside the real one: ${header}`,
      );
    }
  }

  for (const [header, list] of documentByHeader) {
    if (!generatedByHeader.has(header) && !PROSE_TABLES.has(header)) {
      problems.push(`the document has a table the generator does not print, and it is not one of the prose tables: ${header}`);
    }
    if (PROSE_TABLES.has(header) && list.length > 1) {
      problems.push(`a prose table appears more than once, so a stale copy can sit beside the real one: ${header}`);
    }
  }

  return problems;
}

function main() {
  const generated = execFileSync(process.execPath, [GENERATOR], { encoding: 'utf8' });
  const problems = compareTables(parseTables(generated), parseTables(readFileSync(DOCUMENT, 'utf8')));
  if (problems.length === 0) {
    console.log('manifest.md matches the pins: every table the generator prints is present and identical, none appears twice, and the only other tables are the two prose tables this check names.');
    return 0;
  }
  console.error(`manifest.md no longer matches the pins (${problems.length} difference${problems.length === 1 ? '' : 's'}):`);
  for (const problem of problems) console.error(`  - ${problem}`);
  console.error('Regenerate the document with `node specs/079-hybrid-local-first/work-packages/wp-03/manifest-gen.mjs` and paste its tables.');
  return 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main());
