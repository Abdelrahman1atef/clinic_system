import fs from 'fs';
import path from 'path';

/**
 * 079 (#286) review: the idempotency table is exempt from row-level security, and this is the guard that keeps the exemption true.
 *
 * `idempotency_records` has no RLS and no organisation column, so `clinic_app` and `clinic_bypass` can read every row in it. That is safe only while the answers
 * stored in it are **not tenant data**, and today that is a fact about one caller: `shared/payments/sandbox.ts` records a gateway result - a `ChargeResult` or a
 * `RefundResult`, with no patient, no organisation and no copy of the input. Nothing in the table enforces it, and the exemption's comment cannot enforce it
 * either, so the property is held by counting the callers: a second one reds this file and whoever added it has to decide about tenancy rather than inherit an
 * exemption written for somebody else's payload.
 *
 * The scan reads imports, not comments, and carries a positive control - the module itself and its own test are where a match must be found, so a scanner that
 * silently matched nothing cannot pass this file.
 */
const srcDir = path.resolve(__dirname, '../../src');
const rel = (file: string) => path.relative(srcDir, file).replace(/\\/g, '/');

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : full.endsWith('.ts') ? [full] : [];
  });

/**
 * What counts as a caller: the name anywhere in a file, not the import statement that brought it in.
 *
 * The first version matched `import { rememberOnce } from '...'`, and a namespace import slipped past it - `import * as idem from './idempotency'` then
 * `idem.rememberOnce(...)` red nothing, which is exactly the caller the exemption must not inherit. Counting the name is deliberately blunt: a comment that
 * mentions it reds too, and rewording a comment is cheaper than a caller nobody counted.
 */
const CALL = /\brememberOnce\b/;

/** Files that use `rememberOnce` - `rememberOncePostgres`/`rememberOnceRedis` are the two halves behind it, and they live in the module itself. */
const callers = (): string[] =>
  walk(srcDir)
    .filter((file) => rel(file) !== 'shared/idempotency.ts')
    .filter((file) => CALL.test(fs.readFileSync(file, 'utf8')))
    .map(rel)
    .sort();

describe('the idempotency record has one caller, and that is what its RLS exemption rests on (079 #286)', () => {
  it('finds the caller it expects, so a scan that matched nothing cannot pass', () => {
    // The positive control: the one caller the exemption was written for.
    expect(callers()).toContain('shared/payments/sandbox.ts');
  });

  it('counts a namespace import as a caller, not only a named one', () => {
    // The shape that slipped past the first version: the name never appears in an import clause, only at the call site.
    const namespace = "import * as idem from './idempotency';\nexport const replay = (k: string, run: () => Promise<unknown>) => idem.rememberOnce(k, 60, run);";
    expect(CALL.test(namespace)).toBe(true);
    // And the shape it already caught, so the pattern is not tuned to one of the two.
    expect(CALL.test("import { rememberOnce } from '../idempotency';")).toBe(true);
    // The negative control: a file that does not use it is not a caller.
    expect(CALL.test("import { pgQueue } from './queue.pg';")).toBe(false);
  });

  it('has exactly one caller in the application', () => {
    // A second entry here is not a style problem: it means another payload shape is landing in a table every tenant role can read. If that caller's answers are
    // tenant data, the table needs RLS and an organisation column instead of this list growing.
    expect(callers()).toEqual(['shared/payments/sandbox.ts']);
  });
});
