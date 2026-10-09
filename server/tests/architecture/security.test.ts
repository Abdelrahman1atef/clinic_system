import fs from 'fs';
import path from 'path';

const srcDir = path.resolve(__dirname, '../../src');

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : full.endsWith('.ts') ? [full] : [];
  });

const rel = (file: string) => path.relative(srcDir, file).replace(/\\/g, '/');
const files = walk(srcDir);
const contentsOf = (file: string) => fs.readFileSync(file, 'utf8');

/** 026 (R9, FR-013): the client address is read from `req.ip` in exactly one place. */
describe('security architecture rule 1 — client address (R9, FR-013)', () => {
  it('has no x-forwarded-for reader outside shared/request-meta.ts', () => {
    const reads = /\.get\(\s*['"]x-forwarded-for['"]\s*\)/i;
    const offenders = files.filter((f) => rel(f) !== 'shared/request-meta.ts' && reads.test(contentsOf(f))).map(rel);
    expect(offenders).toEqual([]);
  });
});

/** 026 (R17, FR-014): cache keys always start with the organisation, built only through shared/cache.ts. */
describe('security architecture rule 2 — organisation-first cache keys (R17, FR-014)', () => {
  it('passes remember()/invalidatePrefix() only a builder result, never a literal or template string', () => {
    const offenders: string[] = [];
    for (const file of files) {
      if (!file.includes(`${path.sep}modules${path.sep}`)) continue;
      const content = contentsOf(file);
      // A call whose first argument opens with a backtick or a quote is built inline rather than through a
      // shared/cache.ts builder (whose calls read e.g. `remember(patientProfileKey(...), ...)`).
      const matches = content.matchAll(/\b(remember|invalidatePrefix)\(\s*(`|'|")/g);
      for (const m of matches) offenders.push(`${rel(file)}: ${m[1]}(${m[2]}…)`);
    }
    expect(offenders).toEqual([]);
  });
});

/** 026 (R10, FR-009): every production-only script/CLI refuses outside development before doing anything else. */
describe('security architecture rule 3 — production guard (R10, FR-009)', () => {
  const scriptsDir = path.resolve(__dirname, '../../scripts');
  const cliDir = path.resolve(srcDir, 'cli');
  const candidates = [
    ...(fs.existsSync(scriptsDir) ? fs.readdirSync(scriptsDir).filter((f) => /^(seed|perf-).*\.ts$/.test(f)).map((f) => path.join(scriptsDir, f)) : []),
    ...(fs.existsSync(cliDir) ? fs.readdirSync(cliDir).filter((f) => /^demo.*\.ts$/.test(f)).map((f) => path.join(cliDir, f)) : []),
  ];

  it('finds at least the seed script', () => {
    expect(candidates.some((f) => f.endsWith('seed.ts'))).toBe(true);
  });

  it('every candidate imports and calls assertNotProduction', () => {
    const offenders = candidates
      .filter((f) => !/assertNotProduction/.test(fs.readFileSync(f, 'utf8')))
      .map((f) => path.relative(path.resolve(__dirname, '../..'), f));
    expect(offenders).toEqual([]);
  });
});

// Rules 4-6 (unsafe raw SQL / open CORS / jwt.verify without `algorithms`) are added in US2 (Phase 4, 026 tasks.md
// T029) — out of scope for Phases 1-3.
