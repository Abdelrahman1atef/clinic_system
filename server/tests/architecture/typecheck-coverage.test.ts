import fs from 'fs';
import path from 'path';

/**
 * 079 (#281): `server/scripts/**` was in neither tsconfig, so a type error there was found by running the script in CI,
 * or never - `queue-driver-check.ts` carried one in the very argument that sets the retention the check exists to prove,
 * and no gate could see it.
 *
 * The third project (`tsconfig.scripts.json`) closes that hole for `scripts/`. This is the guard that keeps it closed:
 * it walks every TypeScript file under `server/` and asserts one of the three projects includes it, so a new top-level
 * directory (or a `.ts` file dropped beside the code) cannot sit unchecked because nobody edited an include list.
 *
 * The `.mjs` files are a stated decision, not an omission: they stay untyped (the reasoning is in `tsconfig.scripts.json`).
 * The guard asserts the decision has not been reversed by accident - `allowJs` switching on would start type-checking them
 * against their own inferred shapes, which is not what anyone decided.
 */
const serverRoot = path.resolve(__dirname, '../..');
const read = (name: string) => fs.readFileSync(path.join(serverRoot, name), 'utf8');

/**
 * tsconfig is JSONC and the comments are the decisions, so this reads the two fields it needs from the raw text instead
 * of parsing the file: a naive comment stripper eats the `/**\/*` inside an include string.
 */
const readIncludes = (name: string): string[] => {
  const match = read(name).match(/"include"\s*:\s*\[([^\]]*)\]/);
  if (!match) throw new Error(`no include in ${name}`);
  return [...match[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
};
const readsBoolean = (name: string, key: string): boolean => new RegExp(`"${key}"\\s*:\\s*true`).test(read(name));

const PROJECTS = ['tsconfig.json', 'tsconfig.test.json', 'tsconfig.scripts.json'] as const;
const includes = Object.fromEntries(PROJECTS.map((name) => [name, readIncludes(name)])) as Record<(typeof PROJECTS)[number], string[]>;

/** `src/**\/*` -> the `src/` prefix it covers. The three configs use only this shape; a new shape is a deliberate change here. */
const includeToPrefix = (include: string): string => {
  if (!include.endsWith('/**/*')) throw new Error(`unexpected include shape in a tsconfig: ${include}`);
  return include.slice(0, -'/**/*'.length) + '/';
};

const coveredPrefixes = PROJECTS.flatMap((name) => includes[name].map(includeToPrefix));

const walk = (dir: string): string[] =>
  fs
    .readdirSync(path.join(serverRoot, dir), { withFileTypes: true })
    .flatMap((entry) => {
      const rel = path.posix.join(dir, entry.name);
      if (entry.isDirectory()) return entry.name === 'node_modules' || entry.name === 'dist' ? [] : walk(rel);
      return [rel];
    });

const allTsFiles = walk('.').filter((file) => file.endsWith('.ts') && !file.endsWith('.d.ts'));

describe('every server TypeScript file is type-checked by a project (079 #281)', () => {
  it('finds the files it is meant to be guarding', () => {
    expect(allTsFiles.length).toBeGreaterThan(700);
    expect(allTsFiles.some((file) => file.startsWith('scripts/'))).toBe(true);
  });

  it('leaves no TypeScript file outside all three projects', () => {
    const uncovered = allTsFiles.filter((file) => !coveredPrefixes.some((prefix) => file.startsWith(prefix)));
    expect(uncovered).toEqual([]);
  });

  it('runs the scripts project from `npm run typecheck`, so `lint-types` covers it with no workflow change', () => {
    const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
    const typecheck = pkg.scripts.typecheck ?? '';
    for (const project of PROJECTS) expect(typecheck).toContain(`-p ${project}`);
  });

  it('keeps the `.mjs` files untyped on purpose', () => {
    expect(readsBoolean('tsconfig.scripts.json', 'allowJs')).toBe(false);
    expect(readsBoolean('tsconfig.scripts.json', 'checkJs')).toBe(false);
  });

  it('bites: a file in a directory no project lists is reported', () => {
    const uncovered = ['tools/thing.ts', 'src/x.ts', 'scripts/y.ts'].filter(
      (file) => !coveredPrefixes.some((prefix) => file.startsWith(prefix)),
    );
    expect(uncovered).toEqual(['tools/thing.ts']);
  });
});
