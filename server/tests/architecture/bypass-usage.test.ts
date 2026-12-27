import fs from 'fs';
import path from 'path';
import { isAllowed, relative, sourceFiles, specifiersOf, srcDir } from './bypass-allowlist';

/**
 * 028 US1 (research R1, constitution 1.4.0): the bypass client (`config/db-bypass`, `shared/bypass`) skips row-level
 * security, so only an allow-list of callers may import it — platform realm, usage, provisioning and sign-in look-ups,
 * webhook routing, job fan-out, the queues' owner look-ups, and scripts / CLIs. A new importer fails here and must be
 * reviewed. A second rule forbids the array form of `$transaction` (its statements could not carry the organisation).
 * C1-09: the first rule also catches a dynamic `import()` or a `require()` of the client; who reaches it THROUGH an
 * allow-listed file is `bypass-transitive.test.ts`. The allow-list itself is `bypass-allowlist.ts`.
 */
describe('bypass client usage (constitution 1.4.0)', () => {
  it('is imported only from the allow-list (static import, dynamic import() and require)', () => {
    const offenders = sourceFiles(srcDir)
      .filter((file) => specifiersOf(fs.readFileSync(file, 'utf8')).some(({ specifier }) => /(^|\/)(config\/db-bypass|shared\/bypass)$/.test(specifier)))
      .map(relative)
      .filter((file) => !isAllowed(file));
    expect(offenders).toEqual([]);
  });

  it('names the bypass client at every import, so no file reads as the ordinary one (#902)', () => {
    // `import prisma from '../../config/db-bypass'` was in 23 files: a reader saw the ordinary client's name on queries the row-level
    // policies do not filter at all, which is how the next clinic-scoped query gets written through the client that skips the policies.
    // The module no longer has a default export, so the first rule below is also a compile error; this keeps it that way, and the second
    // rule catches an alias that hides the client even when the import is named.
    const offenders: string[] = [];
    // `src/` and the operator scripts alike: `lint-types` checks both, and a script that imports the bypass as `prisma` reads exactly as
    // misleadingly as a module does.
    const scriptsDir = path.resolve(__dirname, '../../scripts');
    const files = [...sourceFiles(srcDir), ...(fs.existsSync(scriptsDir) ? sourceFiles(scriptsDir) : [])];
    for (const file of files) {
      const source = fs.readFileSync(file, 'utf8');
      if (/import\s+[A-Za-z0-9_$]+\s*(?:,\s*\{[^}]*\})?\s*from\s*'[^']*db-bypass'/.test(source)) {
        offenders.push(`${relative(file)}: a default import`);
      }
      // `import * as prisma from '...db-bypass'` compiles, reads exactly like the ordinary client, and is caught by neither of the two rules
      // below unless it is named here - the reviewer's finding on this PR, and the same defect class as everything else tonight: a guard whose
      // title is wider than what it checks.
      for (const match of source.matchAll(/import\s+\*\s+as\s+([A-Za-z0-9_$]+)\s+from\s*'[^']*db-bypass'/g)) {
        if (!/bypass/i.test(match[1])) offenders.push(`${relative(file)}: namespace import as ${match[1]}`);
      }
      for (const match of source.matchAll(/import\s*\{([^}]*)\}\s*from\s*'[^']*db-bypass'/g)) {
        for (const part of match[1].split(',').map((piece) => piece.trim()).filter(Boolean)) {
          const local = part.includes(' as ') ? part.split(' as ')[1].trim() : part;
          if (!/bypass/i.test(local)) offenders.push(`${relative(file)}: ${local}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('never uses the array form of $transaction in src/', () => {
    const offenders = sourceFiles(srcDir)
      .filter((file) => /\$transaction\(\s*(\[|[\w.]+\.map\()/.test(fs.readFileSync(file, 'utf8')))
      .map(relative)
      // config/db.ts runs Prisma's own [set_config, query] batch inside the extension — the one sanctioned use.
      .filter((file) => file !== 'config/db.ts');
    expect(offenders).toEqual([]);
  });
});
