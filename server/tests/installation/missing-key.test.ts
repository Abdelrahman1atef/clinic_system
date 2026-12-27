import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { identityReport } from '../../src/cli/verify-restore';
import { recoveryIdentityVerdict, type KeyFileState } from '../../src/shared/installation-identity/installation-identity.rules';

/**
 * 079 WP-04 T031-05 (OPS-05 §1.5): a restore that carries the dump and no key fails the run and names what is missing - and the state that is NOT that.
 *
 * Asserted as the chain the CLI runs, not as a verdict handed in: the key file's state is read from the path the operator gave, the verdict is derived from
 * it, and the report decides the exit code. `verify-restore.test.ts` already holds each verdict's sentence; what it cannot hold is the composition, and the
 * composition is where the conflation lived that made every restore of a minted installation fail at its last step with the copy intact.
 *
 * The two states are deliberately both here, because a case that tested only the failing one would pass while `not-checked` was treated as `no-key` -
 * which is exactly the defect `installation-identity.rules.ts:49-51` records.
 */
const KEYS = mkdtempSync(join(tmpdir(), 'missing-key-'));
const ID = 'a'.repeat(32);

/** The same expression the CLI evaluates for its second argument: no path offered, a path that is not there, a path in hand. */
const stateOf = (keyFile: string | undefined): KeyFileState => (!keyFile ? 'not-offered' : existsSync(keyFile) ? 'present' : 'missing');

/** What the run decides, given the path the operator passed. */
const run = (keyFile: string | undefined, manifestIdentifier: string | null = ID, localIdentifier: string | null = ID) => {
  const verdict = recoveryIdentityVerdict({ manifestIdentifier, localIdentifier, keyFile: stateOf(keyFile) });
  return identityReport(verdict, { manifest: manifestIdentifier, local: localIdentifier });
};

afterAll(() => rmSync(KEYS, { recursive: true, force: true }));

describe('a restore without its key (T031-05, OPS-05 §1.5)', () => {
  it('fails the run when a key file was offered and is not there, and says which state that is', () => {
    const missing = join(KEYS, 'not-here.pem');
    const result = run(missing);

    expect(result.failsRun).toBe(true);
    expect(result.line).toContain('is not there');
    expect(result.line).toContain(ID);
  });

  it('does not fail the run when no key file was offered at all - an omission is not evidence about the machine', () => {
    // The state that used to be conflated with the one above: a counts-only run, and the reason `not-checked` exists as its own verdict.
    const result = run(undefined);

    expect(result.failsRun).toBe(false);
    expect(result.line).toContain('did not check whose it is');
  });

  it('passes when the key is in hand and belongs to this installation', () => {
    const present = join(KEYS, 'identity.pem');
    writeFileSync(present, 'not-a-real-key-but-the-file-exists');

    const result = run(present);

    expect(result.failsRun).toBe(false);
    expect(result.line).toContain(ID);
  });
});
