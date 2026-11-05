import fs from 'fs';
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

  it('never uses the array form of $transaction in src/', () => {
    const offenders = sourceFiles(srcDir)
      .filter((file) => /\$transaction\(\s*(\[|[\w.]+\.map\()/.test(fs.readFileSync(file, 'utf8')))
      .map(relative)
      // config/db.ts runs Prisma's own [set_config, query] batch inside the extension — the one sanctioned use.
      .filter((file) => file !== 'config/db.ts');
    expect(offenders).toEqual([]);
  });
});
