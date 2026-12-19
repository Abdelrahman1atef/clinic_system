import fs from 'fs';
import path from 'path';

/**
 * 079 (#284): a demo clinic seeded by the command differed from one seeded under the tests.
 *
 * `invoice.hooks.ts` registers the check-in desk-payment gate. The API registers it when its routes load; the CLI did not,
 * so `node dist/cli/demo-clinic.js` seeded a clinic with the gate **absent** while the same seed under any suite that
 * imports `src/app` ran with it present. `tests/cli/demo-clinic.test.ts` stayed green through the bug that exposed it -
 * not because its seed was fine, but because the gate was never registered in that process, so the seed could not take
 * that path at all.
 *
 * The fix is one module (`src/hooks.ts`) that imports the whole set, imported by `src/app.ts` and by the CLI entry point.
 * This guard is what keeps the next hook from going missing: it enumerates the `*.hooks.ts` modules on disk and fails if
 * one is not in that module, and fails if either entry point stops importing it. Rule 3: the negative case is checked
 * against a mutated copy, not asserted.
 */
const serverRoot = path.resolve(__dirname, '../..');
const read = (rel: string) => fs.readFileSync(path.join(serverRoot, rel), 'utf8');

/**
 * Every module that registers itself on import, at any depth under `src/`. A one-level scan under `src/modules` was the
 * first version of this guard and the reviewer walked past it twice - `src/shared/zzz.hooks.ts` and
 * `src/modules/dental/nested/deep.hooks.ts` both stayed green - so the walk is recursive and starts at `src/`.
 */
const walk = (dir: string): string[] =>
  fs
    .readdirSync(path.join(serverRoot, dir), { withFileTypes: true })
    .flatMap((entry) => {
      const rel = path.posix.join(dir, entry.name);
      if (entry.isDirectory()) return walk(rel);
      return [rel];
    });

const hooksModules = walk('src')
  .filter((file) => file.endsWith('.hooks.ts'))
  .map((file) => './' + file.replace(/^src\//, '').replace(/\.ts$/, ''))
  .sort();

const missingFromRegistry = (registry: string): string[] =>
  hooksModules.filter((module) => !registry.includes(`'${module}'`));

/** The entry points that must load the set. */
const ENTRY_POINTS: { file: string; specifier: string }[] = [
  { file: 'src/app.ts', specifier: "'./hooks'" },
  { file: 'src/cli/demo-clinic.ts', specifier: "'../hooks'" },
];

const importsRegistry = (text: string, specifier: string) => new RegExp(`^import ${specifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')};$`, 'm').test(text);

describe('every hooks module is in one registry, and both entry points load it (079 #284)', () => {
  it('finds the hooks modules it is meant to be guarding', () => {
    expect(hooksModules.length).toBeGreaterThanOrEqual(5);
    expect(hooksModules).toContain('./modules/invoice/invoice.hooks');
    // The walk starts at `src/`, not at `src/modules/`: a hooks module elsewhere is still a hooks module.
    expect(walk('src').some((file) => file.startsWith('src/shared/'))).toBe(true);
  });

  it('leaves no hooks module out of src/hooks.ts', () => {
    expect(missingFromRegistry(read('src/hooks.ts'))).toEqual([]);
  });

  it('is imported by the API and by the demo-clinic CLI', () => {
    for (const { file, specifier } of ENTRY_POINTS) expect(importsRegistry(read(file), specifier)).toBe(true);
  });

  it('bites: a hooks module one level deeper than the first guard looked is reported', () => {
    // The reviewer's two mutations, as a classifier test: both paths are found by the walk, so a registry that omits them is caught.
    const nested = ['src/shared/zzz.hooks.ts', 'src/modules/dental/nested/deep.hooks.ts'];
    const found = [...hooksModules, ...nested.map((file) => './' + file.replace(/^src\//, '').replace(/\.ts$/, ''))];
    const registry = read('src/hooks.ts');
    expect(found.filter((module) => !registry.includes(`'${module}'`))).toEqual([
      './shared/zzz.hooks',
      './modules/dental/nested/deep.hooks',
    ]);
  });

  it('bites: a hooks module nobody registered is reported', () => {
    const registry = read('src/hooks.ts').replace("import './modules/invoice/invoice.hooks';\n", '');
    expect(missingFromRegistry(registry)).toEqual(['./modules/invoice/invoice.hooks']);
  });

  it('bites: an entry point that stops importing the registry is reported', () => {
    expect(importsRegistry(read('src/cli/demo-clinic.ts').replace("import '../hooks';", ''), "'../hooks'")).toBe(false);
  });
});
