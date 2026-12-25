#!/usr/bin/env node
/**
 * Every foreign key must point at columns the database has made unique.
 *
 * `prisma validate` proves the Prisma side of that and says nothing about the raw SQL, and a foreign key at a
 * non-unique pair is refused by Postgres at `migrate deploy` — after the schema looked fine, in the one place
 * where reading the failure costs the most. This walks the migration history in order, keeps what each table has
 * been made unique on, and fails on a foreign key whose target set is not (or is not yet) unique.
 *
 * It needs neither a database nor `prisma`. Usage:
 *   node scripts/check-foreign-keys.mjs          # check the whole history
 *   node scripts/check-foreign-keys.mjs --quiet  # only failures
 */
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const serverRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const migrationsDir = join(serverRoot, 'prisma/migrations');
const quiet = process.argv.includes('--quiet');

const cols = (text) => text.split(',').map((part) => part.trim().replace(/^"|"$/g, '')).filter(Boolean);
const key = (list) => [...list].sort().join(',');

/** table -> { columns:Set, unique:Set<sortedKey>, dropped:bool } */
const tables = new Map();
const table = (name) => {
  if (!tables.has(name)) tables.set(name, { columns: new Set(), unique: new Map(), dropped: false });
  return tables.get(name);
};

const foreignKeys = [];
/** A foreign key recorded before a rename names the old table; the rename is resolved when it is checked. */
const renamed = new Map();
let statementCount = 0;

const migrations = readdirSync(migrationsDir)
  .filter((entry) => existsSync(join(migrationsDir, entry, 'migration.sql')))
  .sort();

for (const migration of migrations) {
  const sql = readFileSync(join(migrationsDir, migration, 'migration.sql'), 'utf8')
    // comments and string literals cannot hold a constraint we care about
    .replace(/--[^\n]*/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');

  for (const match of sql.matchAll(/CREATE TABLE "(\w+)" \(([\s\S]*?)\n\);/g)) {
    const [, name, body] = match;
    statementCount += 1;
    const entry = table(name);
    entry.dropped = false;
    for (const column of body.matchAll(/^\s*"(\w+)"\s+[a-z]/gm)) entry.columns.add(column[1]);
    // Kept by constraint name, so a later DROP CONSTRAINT removes exactly the one that was dropped.
    for (const constraint of body.matchAll(/CONSTRAINT "(\w+)" PRIMARY KEY \(([^)]+)\)/g)) entry.unique.set(constraint[1], key(cols(constraint[2])));
    for (const constraint of body.matchAll(/CONSTRAINT "(\w+)" UNIQUE \(([^)]+)\)/g)) entry.unique.set(constraint[1], key(cols(constraint[2])));
    for (const constraint of body.matchAll(/^\s*PRIMARY KEY \(([^)]+)\)/gm)) entry.unique.set(`${name}_pkey`, key(cols(constraint[1])));
    for (const constraint of body.matchAll(/^\s*UNIQUE \(([^)]+)\)/gm)) entry.unique.set(`${name}_${cols(constraint[1]).join('_')}_key`, key(cols(constraint[1])));
    for (const fk of body.matchAll(/FOREIGN KEY \(([^)]+)\)\s*REFERENCES "(\w+)"\(([^)]+)\)/g)) {
      foreignKeys.push({ migration, from: name, columns: cols(fk[1]), to: fk[2], toColumns: cols(fk[3]) });
    }
  }

  for (const match of sql.matchAll(/ALTER TABLE "(\w+)" ADD CONSTRAINT "\w+" (UNIQUE|PRIMARY KEY) \(([^)]+)\)/g)) {
    statementCount += 1;
    table(match[1]).unique.set(match[0].match(/CONSTRAINT "(\w+)"/)[1], key(cols(match[3])));
  }
  for (const match of sql.matchAll(/ALTER TABLE "(\w+)" ADD CONSTRAINT "\w+" FOREIGN KEY \(([^)]+)\)\s*REFERENCES "(\w+)"\(([^)]+)\)/g)) {
    statementCount += 1;
    foreignKeys.push({ migration, from: match[1], columns: cols(match[2]), to: match[3], toColumns: cols(match[4]) });
  }
  for (const match of sql.matchAll(/ALTER TABLE "(\w+)" DROP CONSTRAINT "(\w+)"/g)) {
    statementCount += 1;
    const entry = tables.get(match[1]);
    if (entry) entry.unique.delete(match[2]);
  }
  for (const match of sql.matchAll(/ALTER TABLE "(\w+)" ADD COLUMN "(\w+)"/g)) {
    statementCount += 1;
    table(match[1]).columns.add(match[2]);
  }
  // Postgres accepts a unique index as the target of a foreign key just as it accepts a unique constraint, and the
  // migrations use both, so an index has to count too.
  for (const match of sql.matchAll(/CREATE UNIQUE INDEX (?:IF NOT EXISTS )?"(\w+)" ON "?(\w+)"?\s*(?:\(([^)]+)\)|USING \w+\s*\(([^)]+)\))/g)) {
    statementCount += 1;
    const entry = tables.get(match[2]);
    if (entry) entry.unique.set(match[1], key(cols(match[3] ?? match[4])));
  }
  for (const match of sql.matchAll(/DROP INDEX (?:IF EXISTS )?"(\w+)"/g)) {
    statementCount += 1;
    for (const entry of tables.values()) entry.unique.delete(match[1]);
  }
  // 0_init names tables in PascalCase and later migrations rename them to snake_case, so a rename has to carry the
  // constraints across or every foreign key into the baseline looks unbacked.
  for (const match of sql.matchAll(/ALTER TABLE "?(\w+)"? RENAME TO "?(\w+)"?/g)) {
    statementCount += 1;
    const from = tables.get(match[1]);
    if (from) {
      tables.delete(match[1]);
      tables.set(match[2], from);
    }
    renamed.set(match[1], match[2]);
  }
  for (const match of sql.matchAll(/ALTER TABLE "?(\w+)"? RENAME COLUMN "?(\w+)"? TO "?(\w+)"?/g)) {
    statementCount += 1;
    const entry = tables.get(match[1]);
    if (entry && entry.columns.has(match[2])) {
      entry.columns.delete(match[2]);
      entry.columns.add(match[3]);
    }
  }
  for (const match of sql.matchAll(/DROP TABLE (?:IF EXISTS )?"(\w+)"/g)) {
    statementCount += 1;
    const entry = tables.get(match[1]);
    if (entry) entry.dropped = true;
  }
}

const resolveName = (name) => {
  let current = name;
  for (let hops = 0; renamed.has(current) && hops < 10; hops += 1) current = renamed.get(current);
  return current;
};

const failures = [];
for (const fk of foreignKeys) {
  const target = tables.get(resolveName(fk.to));
  if (!target || target.dropped) {
    failures.push({ ...fk, why: `references table "${fk.to}", which no migration creates` });
    continue;
  }
  if (![...target.unique.values()].includes(key(fk.toColumns))) {
    failures.push({ ...fk, why: `references (${fk.toColumns.join(', ')}) on "${fk.to}", which no unique or primary key covers` });
  }
}

if (!quiet) console.log(`checked ${foreignKeys.length} foreign keys over ${migrations.length} migrations (${statementCount} statements)`);
if (failures.length) {
  for (const failure of failures) {
    console.error(`\n${failure.migration}: ${failure.from}(${failure.columns.join(', ')}) -> ${failure.to}(${failure.toColumns.join(', ')})`);
    console.error(`  ${failure.why}`);
  }
  console.error(`\n${failures.length} foreign key(s) would be refused by Postgres.`);
  process.exit(1);
}
if (!quiet) console.log('every foreign key points at a unique or primary key');
