import fs from 'fs';
import path from 'path';

/**
 * 028 US1 (research R1): `prisma.$transaction([ ... ])` is refused by the application client (its statements could not
 * carry the organisation) — nothing in `src/` may use it. `config/db.ts` runs Prisma's own `[set_config, query]` batch on
 * the unextended client inside its query extension, the only sanctioned use.
 */
const srcDir = path.resolve(__dirname, '../../src');

const files = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? files(full) : entry.name.endsWith('.ts') ? [full] : [];
  });

describe('no array-form $transaction', () => {
  it('is absent from src/ outside config/db.ts', () => {
    const offenders = files(srcDir)
      .filter((file) => !file.endsWith(path.join('config', 'db.ts')) && /\$transaction\(\s*(\[|[\w.]+\.map\()/.test(fs.readFileSync(file, 'utf8')))
      .map((file) => path.relative(srcDir, file));
    expect(offenders).toEqual([]);
  });
});
