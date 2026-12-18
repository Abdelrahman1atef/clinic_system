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

/**
 * 026 (R12, FR-015): raw SQL assembled from unescaped values is a SQL-injection seam. `$queryRaw`/`$executeRaw`
 * tagged templates (bound parameters) are fine; `$queryRawUnsafe`/`$executeRawUnsafe`/`Prisma.raw(` build SQL from
 * strings and are refused everywhere except an explicit, reasoned allowlist entry below (none exists yet).
 */
describe('security architecture rule 4 — no unescaped raw SQL (R12, FR-015)', () => {
  /** `{ file, reason }` — a file may appear here only with a one-line reason a reviewer can check against the code. */
  const ALLOWLIST: { file: string; reason: string }[] = [
    {
      file: 'cli/db-roles.ts',
      reason: '028: DDL (CREATE / ALTER ROLE, GRANT) cannot be parameterised; every statement is a constant, and the only interpolated values are the two role passwords, escaped as SQL literals by `literal()`',
    },
    {
      file: 'config/db.ts',
      reason: '079: the restore check counts every base table the backup manifest counted, and the store tables have no Prisma model to count them through. The identifier is read from `information_schema` in the same function and quoted with every `"` doubled; no caller-supplied value reaches it, and the statement stays a `Prisma.sql` tagged template',
    },
  ];

  it('finds no $queryRawUnsafe / $executeRawUnsafe / Prisma.raw( outside the allowlist', () => {
    // An actual call, not a mention inside a comment/docstring (which always has a leading `.` before the Prisma
    // client method, e.g. `prisma.$queryRawUnsafe(`).
    const pattern = /\.\$queryRawUnsafe\(|\.\$executeRawUnsafe\(|Prisma\.raw\(/;
    const allowed = new Set(ALLOWLIST.map((a) => a.file));
    const offenders = files.filter((f) => !allowed.has(rel(f)) && pattern.test(contentsOf(f))).map(rel);
    expect(offenders).toEqual([]);
  });
});

/** 026 (R12, FR-010, FR-015): `cors(` is never called without an explicit `origin` option (no open/reflect-all CORS). */
describe('security architecture rule 5 — cors() always scoped by an origin allowlist (R12, FR-015)', () => {
  it('every cors( call configures an origin option', () => {
    const offenders: string[] = [];
    for (const file of files) {
      const content = contentsOf(file);
      const matches = content.matchAll(/\bcors\(/g);
      for (const m of matches) {
        // Grab a reasonable window after the call site and check it configures `origin`.
        const window = content.slice(m.index, m.index! + 400);
        if (!/origin\s*:/.test(window)) offenders.push(`${rel(file)}@${m.index}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

/** 026 (FR-015): `jwt.verify` never trusts the token's own `alg` header — every call pins `algorithms`. */
describe('security architecture rule 6 — jwt.verify always pins algorithms (FR-015)', () => {
  it('every jwt.verify( call configures algorithms', () => {
    const offenders: string[] = [];
    for (const file of files) {
      const content = contentsOf(file);
      const matches = content.matchAll(/\bjwt\.verify\(/g);
      for (const m of matches) {
        const window = content.slice(m.index, m.index! + 300);
        if (!/algorithms\s*:/.test(window)) offenders.push(`${rel(file)}@${m.index}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

/** 027 US7 (research R6): Meta's Embedded Signup needs third-party sources on the clinic app host — and never on the console. */
describe('security architecture rule — Content-Security-Policy per host (027)', () => {
  const caddyfile = fs.readFileSync(path.resolve(__dirname, '../../../deploy/Caddyfile'), 'utf8');
  const policies = [...caddyfile.matchAll(/Content-Security-Policy "([^"]+)"/g)].map((m) => m[1]);
  const [app, admin] = policies;

  it('has one policy per host: the clinic app, then the operator console', () => {
    expect(policies).toHaveLength(2);
  });

  it('lets only the clinic app host load Meta\'s script and frame', () => {
    expect(app).toContain('script-src \'self\' https://connect.facebook.net');
    expect(app).toContain('frame-src \'self\' blob: https://www.facebook.com https://web.facebook.com');
    expect(app).toContain('connect-src \'self\' https://www.facebook.com https://graph.facebook.com');
  });

  it('keeps the console\'s policy free of any third-party source', () => {
    expect(admin).not.toMatch(/https?:\/\//);
  });

  // Owner approval 2026-11-04: the PDF library's layout engine is WebAssembly embedded as a data: URL. WebAssembly is allowed, JavaScript eval is not; the console needs neither.
  it('lets only the clinic app run the PDF library\'s WebAssembly, and never allows JavaScript eval', () => {
    const directive = (policy: string, name: string) => new RegExp(`(?:^|; )${name} ([^;]+)`).exec(policy)?.[1].split(' ') ?? [];
    expect(directive(app, 'script-src')).toContain("'wasm-unsafe-eval'");
    expect(directive(app, 'connect-src')).toContain('data:');
    for (const policy of [app, admin]) expect(directive(policy, 'script-src')).not.toContain("'unsafe-eval'");
    expect(directive(admin, 'script-src')).not.toContain("'wasm-unsafe-eval'");
    expect(directive(admin, 'connect-src')).not.toContain('data:');
  });
});
