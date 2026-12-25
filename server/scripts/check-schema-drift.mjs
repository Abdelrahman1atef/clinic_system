#!/usr/bin/env node
/**
 * Holds the `prisma migrate diff` drift to a known, explained set.
 *
 * The migrations are raw SQL and the schema is Prisma, so the two disagree about what foreign keys
 * and indexes are called. That disagreement is cosmetic and would cost a rewrite of 196 migrations to
 * remove. This script keeps it from growing and keeps it from hiding anything new.
 *
 * It fails when:
 *   - a class of drift grows or shrinks (count),
 *   - a line inside a class is renamed, added or removed (sha256 of the normalized sorted lines),
 *   - a class appears that the baseline does not mention,
 *   - a baselined class disappears (then the baseline is stale and must be updated).
 *
 * The hash is what makes renames inside a class fail: a count alone would let one renamed index in and
 * one renamed index out without a peep.
 *
 * The other half of the same question is scripts/check-foreign-keys.mjs: this one compares the schema with the migrations,
 * that one proves every foreign key the migrations create points at a column set they also made unique. Both are needed and
 * neither needs a database except this one, which needs a shadow database for `prisma migrate diff`.
 *
 * Usage:
 *   node scripts/check-schema-drift.mjs                 # check, exit 1 on drift beyond the baseline
 *   node scripts/check-schema-drift.mjs --print         # print the baseline this tree produces
 *   node scripts/check-schema-drift.mjs --diff-file F   # check a saved diff instead of running prisma
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const serverRoot = resolve(here, '..');
const baselinePath = resolve(serverRoot, 'prisma/schema-drift-baseline.json');

const argv = process.argv.slice(2);
const printMode = argv.includes('--print');
const diffFileArg = argv.indexOf('--diff-file');

const CLASSES = [
  [/^Removed foreign key/, 'removed_foreign_key'],
  [/^Added foreign key/, 'added_foreign_key'],
  [/^Renamed the foreign key/, 'renamed_foreign_key'],
  [/^Removed index/, 'removed_index'],
  [/^Added index/, 'added_index'],
  [/^Renamed index/, 'renamed_index'],
  [/^Removed unique index/, 'removed_unique_index'],
  [/^Added unique index/, 'added_unique_index'],
  [/^Altered column/, 'altered_column'],
  [/^Altered table/, 'altered_table'],
  [/^Added table/, 'added_table'],
  [/^Removed table/, 'removed_table'],
];

function classify(text) {
  for (const [pattern, name] of CLASSES) if (pattern.test(text)) return name;
  // Never fold an unknown change into a known bucket: an unclassified line is its own class and will
  // show up as a new class against the baseline, which is the point.
  return `unclassified:${text.replace(/[^a-z]+/gi, '_').slice(0, 60).toLowerCase()}`;
}

function readDiff() {
  if (diffFileArg !== -1) {
    const file = argv[diffFileArg + 1];
    if (!file) throw new Error('--diff-file needs a path');
    return readFileSync(file, 'utf8');
  }
  const args = [
    'prisma',
    'migrate',
    'diff',
    '--from-migrations',
    'prisma/migrations',
    '--to-schema-datamodel',
    'prisma/schema.prisma',
    '--shadow-database-url',
    process.env.SHADOW_DATABASE_URL ?? '',
  ];
  const run = spawnSync('npx', args, { cwd: serverRoot, encoding: 'utf8' });
  // 0 = no diff, 2 = there is a diff. Anything else is the command failing, which is not a verdict.
  if (run.status !== 0 && run.status !== 2) {
    throw new Error(`prisma migrate diff exited ${run.status}\n${run.stderr || run.stdout}`);
  }
  return (run.stdout || '') + (run.stdout ? '' : run.stderr || '');
}

/** table\tclass\tnormalized text, one per changed line. */
function parse(raw) {
  const entries = [];
  let table = '(unknown table)';
  for (const line of raw.split('\n')) {
    const tableHit = line.match(/^\[.\]\s+Changed the `([^`]+)` table/);
    if (tableHit) {
      table = tableHit[1];
      continue;
    }
    const changeHit = line.match(/^\s+\[[^\]]\]\s+(.*\S)\s*$/);
    if (!changeHit) continue;
    const text = changeHit[1].replace(/\s+/g, ' ');
    entries.push({ table, klass: classify(text), text, key: `${table}\t${classify(text)}\t${text}` });
  }
  return entries;
}

function summarize(entries) {
  const byClass = new Map();
  for (const entry of entries) {
    if (!byClass.has(entry.klass)) byClass.set(entry.klass, []);
    byClass.get(entry.klass).push(entry);
  }
  const out = {};
  for (const klass of [...byClass.keys()].sort()) {
    const rows = byClass.get(klass);
    const keys = rows.map((r) => r.key).sort();
    out[klass] = {
      count: keys.length,
      sha256: createHash('sha256').update(keys.join('\n')).digest('hex'),
      tables: [...new Set(rows.map((r) => r.table))].sort(),
    };
  }
  return out;
}

function main() {
  const entries = parse(readDiff());
  const live = summarize(entries);

  if (printMode) {
    const printable = {};
    for (const [klass, entry] of Object.entries(live)) printable[klass] = { count: entry.count, sha256: entry.sha256, tables: entry.tables };
    process.stdout.write(`${JSON.stringify({ classes: printable }, null, 2)}\n`);
    return 0;
  }

  const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
  const expected = baseline.classes ?? {};
  const failures = [];

  for (const klass of Object.keys(live).sort()) {
    const got = live[klass];
    const want = expected[klass];
    if (!want) {
      failures.push(`${klass}: ${got.count} lines, not in the baseline. A new class of drift is a decision, not a bump.`);
      continue;
    }
    if (got.count !== want.count) {
      const direction = got.count > want.count ? 'grew' : 'shrank';
      failures.push(`${klass}: diff ${direction}, ${want.count} -> ${got.count} lines.`);
    }
    if (got.sha256 !== want.sha256) {
      failures.push(`${klass}: lines changed inside the class (same or different count). sha256 ${want.sha256.slice(0, 12)} -> ${got.sha256.slice(0, 12)}.`);
    }
    if (JSON.stringify(got.tables) !== JSON.stringify(want.tables)) {
      const added = got.tables.filter((t) => !want.tables.includes(t));
      const removed = want.tables.filter((t) => !got.tables.includes(t));
      if (added.length) failures.push(`${klass}: tables added: ${added.join(', ')}`);
      if (removed.length) failures.push(`${klass}: tables gone: ${removed.join(', ')}`);
    }
  }

  for (const klass of Object.keys(expected).sort()) {
    if (!live[klass]) {
      failures.push(`${klass}: baselined with ${expected[klass].count} lines but no longer in the diff. The baseline is stale; remove the entry.`);
    }
  }
  const total = Object.values(live).reduce((sum, c) => sum + c.count, 0);

  if (failures.length) {
    process.stdout.write(`schema drift is not what prisma/schema-drift-baseline.json says (${total} lines live)\n`);
    for (const failure of failures) process.stdout.write(`  - ${failure}\n`);
    process.stdout.write(
      'Run `node scripts/check-schema-drift.mjs --print` and compare it with prisma/schema-drift-baseline.json to see which lines moved.\n' +
        'If the change is intended, update the baseline in the same commit and explain it there. If it is not, revert it.\n',
    );
    return 1;
  }

  const summary = Object.entries(live)
    .map(([klass, c]) => `${klass}=${c.count}`)
    .join(' ');
  process.stdout.write(`schema drift matches the baseline: ${total} lines over ${Object.keys(live).length} classes (${summary})\n`);
  return 0;
}

try {
  process.exit(main());
} catch (error) {
  process.stdout.write(`check-schema-drift: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}
