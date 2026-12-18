import fs from 'fs';
import path from 'path';

/**
 * 079: the plan-based guard reads statements out of tagged templates. A `$queryRawUnsafe` with a string built at runtime is never handed to it, so the strongest
 * check in the world would plan nothing - which makes this the check that keeps the other check honest.
 *
 * The allow map starts **empty** and is meant to stay that way: anything that needs dynamic SQL builds it from `Prisma.sql` fragments, which are tagged templates
 * and therefore visible to the guard.
 */
const ALLOWED: Record<string, string> = {
  // One entry, not zero: the database bootstrap runs DDL as the owner role before the application role exists, so it cannot use the application client. Its
  // statements are built here, and its *values* - the role passwords from `DB_APP_PASSWORD` / `DB_BYPASS_PASSWORD` - are escaped by `literal()` rather than being
  // constants, which is why the entry carries the two assertions below instead of a claim about its inputs.
  'cli/db-roles.ts': 'DDL bootstrap as the owner role; values escaped by literal(); CLI-only',
};

const sourceFiles = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? sourceFiles(full) : entry.name.endsWith('.ts') ? [full] : [];
  });

describe('the one allowed entry is a CLI that cannot reach the runtime', () => {
  it('is not imported by anything outside the CLI, and does not use the bypass client', () => {
    const src = path.resolve(__dirname, '../../src');
    const importers = sourceFiles(src)
      .map((file) => ({ file: path.relative(src, file).split(path.sep).join('/'), code: fs.readFileSync(file, 'utf8') }))
      .filter(({ file, code }) => file !== 'cli/db-roles.ts' && /from\s+['"][^'"]*db-roles['"]/.test(code))
      .map(({ file }) => file)
      // The other CLI entry points may use it: they run before the application starts, like it does.
      .filter((file) => !file.startsWith('cli/'));
    expect(importers).toEqual([]);
    const code = fs.readFileSync(path.resolve(src, 'cli/db-roles.ts'), 'utf8');
    expect(/db-bypass|shared\/bypass/.test(code)).toBe(false);
  });
});

describe('src/ builds no raw SQL from strings', () => {
  it('has no $queryRawUnsafe or $executeRawUnsafe outside the empty allow map', () => {
    const src = path.resolve(__dirname, '../../src');
    const offenders = sourceFiles(src)
      .filter((file) => {
        // Comments are stripped first: two repositories name `$queryRawUnsafe` in a comment to say they never use it, and a guard that reads prose is the same
        // mistake this file is about.
        const code = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
        return /\$(queryRawUnsafe|executeRawUnsafe)\s*[`(]/.test(code);
      })
      .map((file) => path.relative(src, file).split(path.sep).join('/'))
      .filter((file) => !(file in ALLOWED));
    expect(offenders).toEqual([]);
  });
});
