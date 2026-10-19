#!/usr/bin/env node
// 026 (US6, R22, FR-032): fails the `migrations` CI job when a migration added on this branch (relative to
// `--base`, default `origin/master`) drops/renames a table or column, widens a type or adds NOT NULL without
// a `-- rollback-safe: <reason>` line explaining why the previous release's code still works against it
// (expand/contract — see docs/operations/release-rollback.md). Run from `server/`:
//
//   node scripts/check-migration-safety.mjs [--base <ref>]
//
// In CI the checkout step needs `fetch-depth: 0` (or an explicit `git fetch origin master`) so `<base>` is
// resolvable — `git diff <base>...HEAD` already compares against the merge base, which is what CI wants.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Order does not matter; each check is independent and a file can trip more than one.
const DANGEROUS_PATTERNS = [
  { name: 'DROP TABLE', re: /\bDROP\s+TABLE\b/i },
  { name: 'DROP COLUMN', re: /\bDROP\s+COLUMN\b/i },
  { name: 'RENAME COLUMN', re: /\bRENAME\s+COLUMN\b/i },
  { name: 'RENAME TO', re: /\bRENAME\s+TO\b/i },
  { name: 'ALTER COLUMN ... TYPE', re: /\bALTER\s+COLUMN\b(?:(?!;).)*?\bTYPE\b/is },
  { name: 'SET NOT NULL', re: /\bSET\s+NOT\s+NULL\b/i },
];

const ROLLBACK_SAFE_RE = /^\s*--\s*rollback-safe:\s*\S.*$/im;

/** Pure: which dangerous statement kinds appear in this migration's SQL. */
export function findDangerousStatements(sql) {
  return DANGEROUS_PATTERNS.filter(({ re }) => re.test(sql)).map(({ name }) => name);
}

/** Pure: is this migration's SQL safe to ship (no dangerous statement, or annotated)? */
export function checkMigrationSql(sql) {
  const dangers = findDangerousStatements(sql);
  if (dangers.length === 0) return { ok: true, dangers };
  return { ok: ROLLBACK_SAFE_RE.test(sql), dangers };
}

/** Migration SQL files added on this branch relative to `base`, as paths relative to `cwd`. */
export function listAddedMigrationFiles({ base, migrationsDir = 'prisma/migrations', cwd = process.cwd() }) {
  const output = execFileSync(
    'git',
    // `--relative`: paths relative to `cwd` (git prints repo-root paths otherwise, so `server/` + `server/prisma/…` broke).
    ['diff', '--name-status', '--relative', '--diff-filter=A', `${base}...HEAD`, '--', migrationsDir],
    { cwd, encoding: 'utf8' },
  );
  return output
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.split(/\s+/).slice(1).join(' '))
    .filter((file) => file.endsWith('migration.sql'));
}

/** Added migrations (via git) checked for safety; each result names its file. */
export function checkAddedMigrations({ base, migrationsDir = 'prisma/migrations', cwd = process.cwd() }) {
  const files = listAddedMigrationFiles({ base, migrationsDir, cwd });
  return files.map((relFile) => {
    const sql = fs.readFileSync(path.join(cwd, relFile), 'utf8');
    return { file: relFile, ...checkMigrationSql(sql) };
  });
}

function parseArgs(argv) {
  const baseIdx = argv.indexOf('--base');
  const base = baseIdx >= 0 ? argv[baseIdx + 1] : 'origin/master';
  const checkIdx = argv.indexOf('--check');
  const checkFiles = checkIdx >= 0 ? argv.slice(checkIdx + 1) : null;
  return { base, checkFiles };
}

function main() {
  const { base, checkFiles } = parseArgs(process.argv.slice(2));

  // `--check <file...>`: test-only / scripting escape hatch that checks specific migration.sql files directly,
  // without a git history to diff against (used by tests/architecture/migration-safety.test.ts via a child
  // process — spawning `node` is the only reliable way to exercise an ESM script from this project's
  // CommonJS/ts-jest test suite).
  if (checkFiles) {
    const results = checkFiles.map((file) => ({ file, ...checkMigrationSql(fs.readFileSync(file, 'utf8')) }));
    for (const result of results) {
      const flags = result.dangers.length ? ` (${result.dangers.join(', ')})` : '';
      console.log(`${result.ok ? 'OK  ' : 'FAIL'} ${result.file}${flags}`);
    }
    process.exitCode = results.some((r) => !r.ok) ? 1 : 0;
    return;
  }

  let results;
  try {
    results = checkAddedMigrations({ base, cwd: process.cwd() });
  } catch (err) {
    console.error(`check-migration-safety: could not diff migrations against '${base}': ${err.message}`);
    process.exitCode = 1;
    return;
  }

  if (results.length === 0) {
    console.log(`check-migration-safety: no new migrations relative to ${base}.`);
    return;
  }

  for (const result of results) {
    const flags = result.dangers.length ? ` (${result.dangers.join(', ')})` : '';
    console.log(`${result.ok ? 'OK  ' : 'FAIL'} ${result.file}${flags}`);
  }

  const failed = results.filter((r) => !r.ok);
  if (failed.length > 0) {
    console.error(
      `\ncheck-migration-safety: ${failed.length} migration(s) contain a destructive statement with no ` +
        "'-- rollback-safe: <reason>' line (expand/contract — see docs/operations/release-rollback.md).",
    );
    process.exitCode = 1;
  }
}

const isMain = (() => {
  try {
    return fileURLToPath(import.meta.url) === path.resolve(process.argv[1] ?? '');
  } catch {
    return false;
  }
})();

if (isMain) {
  main();
}
