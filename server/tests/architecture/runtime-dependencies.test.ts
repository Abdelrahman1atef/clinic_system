import fs from 'fs';
import path from 'path';
import { builtinModules } from 'module';

/**
 * 079 (#269, #288): everything `src` imports at runtime is a runtime dependency.
 *
 * The failure this exists for: `shared/queue.pg.ts` imports `pg-boss` dynamically, and `pg-boss` was a **devDependency**. The api image installs with
 * `npm ci --omit=dev`, so the shipped container died at boot - `Cannot find module 'pg-boss'` at `/app/dist/shared/queue.pg.js`, then a restart loop, then
 * `/health/ready` 503 for as long as the stack lived - and the `e2e` job's own log dump is where it was finally read. No job could see it before: every
 * suite and every script runs from the source tree, where dev dependencies are installed.
 *
 * The rule is the one the packaging already assumes: a package `src` reaches for is in `dependencies`. `devDependencies` are for the tools that build and
 * test the thing, not for the thing.
 */
const SERVER = path.resolve(__dirname, '../..');
const pkg = JSON.parse(fs.readFileSync(path.join(SERVER, 'package.json'), 'utf8')) as {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};
const dependencies = Object.keys(pkg.dependencies ?? {});
const devDependencies = Object.keys(pkg.devDependencies ?? {});

/**
 * The packages `src` may import that are deliberately not runtime dependencies, each with the reason it is safe.
 *
 * **Empty on purpose, and that is a decision rather than an oversight.** An entry here says "the api image does not need this at run time", so it belongs to
 * something only a development path reaches - a type-only import, a tool that runs from the source tree. Nothing in `src` qualifies today: the imports are
 * all things the server runs. Adding one should be a conversation, not a convenience.
 */
const EXCEPTIONS: Record<string, string> = {};

const sources = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sources(full);
    return entry.name.endsWith('.ts') ? [full] : [];
  });

/** `fs`, `path`, `node:fs` … are the runtime, not packages: `builtinModules` is the list, without and with the prefix. */
const BUILTINS = new Set(builtinModules);

/** The package a specifier comes from, or `null` for a relative path, an absolute path or a node builtin. */
const packageOf = (specifier: string): string | null => {
  if (specifier.startsWith('.') || specifier.startsWith('/') || specifier.startsWith('node:')) return null;
  const parts = specifier.split('/');
  const name = specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
  return BUILTINS.has(name) ? null : name;
};

/**
 * An import specifier, in the shapes `src` uses: `import … from 'x'`, `import 'x'`, `export … from 'x'`, `import('x')`, `require('x')`.
 *
 * The `from` is anchored to an import or export clause on purpose: SQL in this codebase reads `… from 'another marketing message today'`, and a bare
 * `from '…'` pattern classified two SQL strings as packages the first time this ran.
 */
const SPECIFIER = /(?:import\s+(?:type\s+)?(?:[^'";]*?from\s*)?|export\s+(?:type\s+)?[^'";]*?from\s*|import\s*\(\s*|require\s*\(\s*)['"]([^'"]+)['"]/g;

/** Every package `src` imports, static or dynamic, and the first file that imports it. */
const imported = new Map<string, string>();
/** Every file that imports a package - the first one is kept in `imported`, and this keeps all of them. */
const importers = new Map<string, string[]>();
for (const file of sources(path.join(SERVER, 'src'))) {
  const source = fs.readFileSync(file, 'utf8');
  for (const match of source.matchAll(SPECIFIER)) {
    const name = packageOf(match[1]);
    if (name) {
      const at = path.relative(SERVER, file).split(path.sep).join('/');
      if (!imported.has(name)) imported.set(name, at);
      importers.set(name, [...(importers.get(name) ?? []), at]);
    }
  }
}

/** The packages a set of imports names that no runtime dependency provides. Takes the map so the rule itself can be exercised with a synthetic one. */
const offendersFor = (map: Map<string, string>, exceptions: Record<string, string> = EXCEPTIONS): { package: string; in: string; dev: boolean }[] =>
  [...map.entries()]
    .filter(([name]) => !dependencies.includes(name) && !(name in exceptions))
    .map(([name, at]) => ({ package: name, in: at, dev: devDependencies.includes(name) }));

describe('what the server imports at runtime is installed at runtime', () => {
  it('classifies a specifier as a package, a path or a builtin (positive control)', () => {
    // Without these the rule below would pass on a classifier that returned null for everything.
    expect(packageOf('pg-boss')).toBe('pg-boss');
    expect(packageOf('pg-boss/dist/plans')).toBe('pg-boss');
    expect(packageOf('@prisma/client/runtime')).toBe('@prisma/client');
    expect(packageOf('./queue-types')).toBeNull();
    expect(packageOf('node:crypto')).toBeNull();
    expect(packageOf('fs')).toBeNull();
    expect(packageOf('path/posix')).toBeNull();
    expect(packageOf('/abs/path')).toBeNull();
  });

  it('reads the imports it claims to read', () => {
    // The dynamic import in the driver is the one that shipped broken; naming it here keeps the scan from passing while reading nothing. There are two
    // importers of `pg-boss` now - the driver, and the installer that creates the schema as the owner (#279 part 2) - and the map holds one file per package,
    // so the assertion is about the set rather than about whichever file the scan reached last.
    expect(importers.get('pg-boss')).toEqual(expect.arrayContaining(['src/shared/queue.pg.ts', 'src/cli/queue-schema.ts']));
    expect(imported.size).toBeGreaterThan(10);
  });

  it('flags a dev-only package, and leaves an excepted one alone (positive control for the rule)', () => {
    // The rule is exercised with a map of its own: a package nothing provides is an offender, and the same package named in the exceptions is not. Without
    // this, an empty exception list would be a rule nobody has ever seen work.
    expect(offendersFor(new Map([['only-in-dev', 'src/x.ts']]))).toEqual([{ package: 'only-in-dev', in: 'src/x.ts', dev: false }]);
    expect(offendersFor(new Map([['only-in-dev', 'src/x.ts']]), { 'only-in-dev': 'reached by a test only' })).toEqual([]);
    // And an exception that has been added to the real list must still be dev-only: a runtime dependency listed there would be a stale entry.
    for (const name of Object.keys(EXCEPTIONS)) expect(devDependencies).toContain(name);
  });

  it('names no package that only a development dependency provides', () => {
    expect(offendersFor(imported)).toEqual([]);
  });

  it('keeps pg-boss a runtime dependency, because the api image installs with --omit=dev', () => {
    // Named separately from the rule above so a failure reads as this defect rather than as a list.
    expect(dependencies).toContain('pg-boss');
  });
});
