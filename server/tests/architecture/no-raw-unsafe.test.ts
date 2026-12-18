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
  // One entry, not zero: the database bootstrap runs DDL as the owner role, where the statement list is the point and every value is a constant from this file.
  // It is a CLI that runs before the application role exists, so it cannot use the application client. Anything else that needs dynamic SQL builds it from
  // `Prisma.sql` fragments, which are tagged templates and therefore visible to the plan guard.
  'cli/db-roles.ts': 'DDL bootstrap as the owner role, constants only',
};

const sourceFiles = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? sourceFiles(full) : entry.name.endsWith('.ts') ? [full] : [];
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
