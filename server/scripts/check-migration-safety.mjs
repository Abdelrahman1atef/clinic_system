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
  // D1 (audit REL-03, C7-12): the previous release's Prisma client cannot read a row that holds an enum value it does not know, so a
  // value added here may be WRITTEN only one release later - the note says how the previous release copes (or that nothing writes it yet).
  { name: 'ALTER TYPE ... ADD VALUE', re: /\bALTER\s+TYPE\b(?:(?!;).)*?\bADD\s+VALUE\b/is },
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

/**
 * D1 (REL-03): full-history mode. The diff-based check is a no-op on `master` itself (nothing is "added on this branch"), so a
 * migration that slipped through stays unseen. `--all` checks EVERY migration.sql; the ones that were already in the history when
 * this mode began and carry no note are listed in `migration-safety-baseline.json` (reviewed once, never grown without a reason).
 * A migration with a dangerous statement that is neither annotated nor in the baseline fails; so does a baseline entry that is gone
 * or no longer needs it, so the list cannot rot.
 */
export function checkAllMigrations({ migrationsDir = 'prisma/migrations', baselineFile = 'prisma/migration-safety-baseline.json', cwd = process.cwd() } = {}) {
  const dir = path.join(cwd, migrationsDir);
  const names = fs.readdirSync(dir).filter((n) => fs.existsSync(path.join(dir, n, 'migration.sql'))).sort();
  const baselinePath = path.join(cwd, baselineFile);
  const baseline = new Set(fs.existsSync(baselinePath) ? JSON.parse(fs.readFileSync(baselinePath, 'utf8')) : []);
  const unannotated = [];
  for (const name of names) {
    const result = checkMigrationSql(fs.readFileSync(path.join(dir, name, 'migration.sql'), 'utf8'));
    if (!result.ok) unannotated.push(name);
  }
  return {
    unannotated,
    newlyFailing: unannotated.filter((n) => !baseline.has(n)),
    staleBaseline: [...baseline].filter((n) => !unannotated.includes(n)),
  };
}

function parseArgs(argv) {
  const baseIdx = argv.indexOf('--base');
  const base = baseIdx >= 0 ? argv[baseIdx + 1] : 'origin/master';
  const checkIdx = argv.indexOf('--check');
  const checkFiles = checkIdx >= 0 ? argv.slice(checkIdx + 1) : null;
  return { base, checkFiles, all: argv.includes('--all'), writeBaseline: argv.includes('--write-baseline') };
}

function main() {
  const { base, checkFiles, all, writeBaseline } = parseArgs(process.argv.slice(2));

  if (all || writeBaseline) {
    const outcome = checkAllMigrations({});
    if (writeBaseline) {
      fs.writeFileSync('prisma/migration-safety-baseline.json', `${JSON.stringify(outcome.unannotated, null, 2)}\n`);
      console.log(`check-migration-safety: baseline written (${outcome.unannotated.length} migrations).`);
      return;
    }
    for (const name of outcome.newlyFailing) console.error(`FAIL ${name}: dangerous statement without '-- rollback-safe: <reason>' and not in the baseline`);
    for (const name of outcome.staleBaseline) console.error(`STALE ${name}: in the baseline but no longer needs it (or is gone) - remove it from prisma/migration-safety-baseline.json`);
    console.log(`check-migration-safety --all: ${outcome.unannotated.length} unannotated in history, ${outcome.newlyFailing.length} new, ${outcome.staleBaseline.length} stale.`);
    process.exitCode = outcome.newlyFailing.length || outcome.staleBaseline.length ? 1 : 0;
    return;
  }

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
