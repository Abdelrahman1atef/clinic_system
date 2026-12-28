/**
 * 079 (WP-06 slice 1, task 4): the whole gate, one case per row of the acceptance table, plus the two properties that make the answer usable -
 * one line on stdout (B3) and a code that tells "this machine is not ready" from "this package must not be trusted" (B4).
 */
import fs from 'fs';
import path from 'path';

import { driverInvocation, main, verify, type VerifyInputs } from '../../src/cli/update/cli';
import { GIB, makeConfiguration, makeInstallation, makePackage, manifestFor, OTHER_BYTES, SET_ONE, tmpDir, TRUST_FILE_BODY } from './fixtures';

const THUMBPRINT = TRUST_FILE_BODY.certificate_thumbprints[0];

const inputs = (overrides: Partial<VerifyInputs> = {}): VerifyInputs => ({
  packageDir: makePackage().dir,
  installationDir: makeInstallation('0.1.0'),
  configurationDir: makeConfiguration(TRUST_FILE_BODY, { installedVersion: '0.1.0' }),
  signature: { kind: 'installer-signed-by', manifestThumbprint: THUMBPRINT, thumbprint: THUMBPRINT },
  appliedMigrations: [...SET_ONE],
  freeBytes: 100 * GIB,
  ...overrides,
});

describe('kelancare-update verify (WP-06 slice 1, task 4)', () => {
  it('accepts a signed, trusted, compatible package (A11)', () => {
    expect(verify(inputs())).toEqual({ code: 0, line: 'ACCEPTED  kelancare 0.2.0 can be applied to this installation' });
  });

  it('refuses a package whose manifest signature is missing, exit 4 (A0)', () => {
    const verdict = verify(inputs({ signature: { kind: 'manifest-signature-missing' } }));
    expect(verdict.code).toBe(4);
    expect(verdict.line).toBe("REFUSED  the update package's manifest is not signed, and this machine only applies signed updates");
  });

  it('refuses every package on a machine with no trust file, exit 3 (A1)', () => {
    const verdict = verify(inputs({ configurationDir: makeConfiguration(null, { installedVersion: '0.1.0' }) }));
    expect(verdict).toEqual({ code: 3, line: 'REFUSED  no signing certificate is configured on this machine, so no update can be applied' });
  });

  it('refuses an unsigned installer, exit 4 (A2)', () => {
    expect(verify(inputs({ signature: { kind: 'installer-unsigned', manifestThumbprint: THUMBPRINT } })).code).toBe(4);
  });

  it('refuses a signer this machine does not trust, exit 4 (A3)', () => {
    const verdict = verify(inputs({ signature: { kind: 'installer-signed-by', manifestThumbprint: THUMBPRINT, thumbprint: '0000000000000000000000000000000000000000' } }));
    expect(verdict.code).toBe(4);
    expect(verdict.line).toBe('REFUSED  the update package is signed, but not by a certificate this machine trusts');
  });

  it('refuses a manifest edited after signing, exit 4 (A4)', () => {
    expect(verify(inputs({ signature: { kind: 'manifest-signature-mismatch' } })).code).toBe(4);
  });

  it('refuses an installer replaced under an untouched manifest, exit 4 (A5)', () => {
    const fixture = makePackage();
    fs.writeFileSync(fixture.installerPath, OTHER_BYTES);
    const verdict = verify(inputs({ packageDir: fixture.dir }));
    expect(verdict.code).toBe(4);
    expect(verdict.line).toBe('REFUSED  the installer in the update package is not the one its manifest describes');
  });

  it('refuses a package for another product, exit 3 (A6)', () => {
    const verdict = verify(inputs({ packageDir: makePackage({ manifest: manifestFor({ product: 'otherclinic' }) }).dir }));
    expect(verdict.code).toBe(3);
    expect(verdict.line).toBe('REFUSED  the update package is for otherclinic 0.2.0, and this installation is kelancare 0.1.0');
  });

  it('refuses the version already installed, exit 3 (A6)', () => {
    expect(verify(inputs({ packageDir: makePackage({ manifest: manifestFor({ version: '0.1.0' }) }).dir })).code).toBe(3);
  });

  it('refuses a database at a migration the package does not name, exit 3 (A7)', () => {
    const verdict = verify(inputs({ appliedMigrations: [...SET_ONE, '20261222050000_extra'] }));
    expect(verdict.code).toBe(3);
    expect(verdict.line).toBe("REFUSED  this installation's database is at 20261222050000_extra, which this update cannot start from");
  });

  it('refuses an applied set that equals none the package names, exit 3 (A8)', () => {
    const verdict = verify(inputs({ appliedMigrations: [SET_ONE[0]] }));
    expect(verdict.code).toBe(3);
    expect(verdict.line).toBe("REFUSED  this installation's database does not match any version this product can update from");
  });

  it('refuses a package signed under an older trust epoch, exit 4 (A9)', () => {
    const verdict = verify(inputs({ configurationDir: makeConfiguration({ ...TRUST_FILE_BODY, epoch: 2 }, { installedVersion: '0.1.0' }) }));
    expect(verdict.code).toBe(4);
    expect(verdict.line).toBe('REFUSED  the update package was signed under an older trust epoch than this machine accepts');
  });

  it('refuses 2 GB free when the update needs 6, exit 3 (A10)', () => {
    expect(verify(inputs({ freeBytes: 2 * GIB }))).toEqual({ code: 3, line: 'REFUSED  this machine has 2 GB free, and the update needs 6 GB' });
  });

  it('refuses require_signature: false before it reads anything else about the package, exit 3 (C1)', () => {
    const verdict = verify(inputs({ configurationDir: makeConfiguration({ ...TRUST_FILE_BODY, require_signature: false }, { installedVersion: '0.1.0' }) }));
    expect(verdict.code).toBe(3);
    expect(verdict.line).toContain('require_signature is false');
  });

  it('checks the package\'s own integrity before the machine\'s state, so a forged package is never reported as a setup problem', () => {
    const fixture = makePackage();
    fs.writeFileSync(fixture.installerPath, OTHER_BYTES);
    const verdict = verify(inputs({ packageDir: fixture.dir, configurationDir: makeConfiguration(null, { installedVersion: '0.1.0' }) }));
    expect(verdict.code).toBe(4);
  });

  it('prints one line and nothing else, for every verdict (B3)', () => {
    const verdicts = [
      verify(inputs()),
      verify(inputs({ configurationDir: makeConfiguration(null, { installedVersion: '0.1.0' }) })),
      verify(inputs({ signature: { kind: 'installer-unsigned', manifestThumbprint: THUMBPRINT } })),
    ];
    for (const verdict of verdicts) {
      expect(verdict.line).not.toContain('\n');
      expect(verdict.line.split('\n')).toHaveLength(1);
      expect(verdict.line.startsWith('ACCEPTED  ') || verdict.line.startsWith('REFUSED  ')).toBe(true);
    }
  });

  it('keeps "not ready" and "must not be trusted" distinguishable, never one non-zero code (B4)', () => {
    const codes = new Set([
      verify(inputs()).code,
      verify(inputs({ configurationDir: makeConfiguration(null, { installedVersion: '0.1.0' }) })).code,
      verify(inputs({ signature: { kind: 'installer-unsigned', manifestThumbprint: THUMBPRINT } })).code,
    ]);
    expect([...codes].sort()).toEqual([0, 3, 4]);
  });
});

describe('the command (WP-06 slice 1, task 4)', () => {
  const writeJson = (dir: string, name: string, body: unknown): string => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, JSON.stringify(body));
    return file;
  };

  const run = (argv: string[]): { code: number; out: string } => {
    const write = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    try {
      const code = main(argv);
      return { code, out: write.mock.calls.map((call) => String(call[0])).join('') };
    } finally {
      write.mockRestore();
    }
  };

  it('answers 0 and one line for an accepted package', () => {
    const scratch = tmpDir('cli');
    const signature = writeJson(scratch, 'signature.json', { kind: 'installer-signed-by', manifestThumbprint: THUMBPRINT, thumbprint: THUMBPRINT });
    const migrations = writeJson(scratch, 'migrations.json', SET_ONE);
    const result = run([
      'verify',
      '--package',
      makePackage().dir,
      '--installation',
      makeInstallation('0.1.0'),
      '--configuration',
      makeConfiguration(TRUST_FILE_BODY, { installedVersion: '0.1.0' }),
      '--signature',
      signature,
      '--migrations',
      migrations,
      '--free-bytes',
      String(100 * GIB),
    ]);
    expect(result.code).toBe(0);
    expect(result.out).toBe('ACCEPTED  kelancare 0.2.0 can be applied to this installation\n');
  });

  it('refuses rather than guessing when it was not told what the signature check found', () => {
    const result = run(['verify', '--package', makePackage().dir]);
    expect(result.code).toBe(3);
    expect(result.out).toBe('REFUSED  the update gate was not told what the signature check found, so nothing can be verified\n');
  });

  it('refuses rather than guessing when it was not told the applied migrations', () => {
    const scratch = tmpDir('cli');
    const signature = writeJson(scratch, 'signature.json', { kind: 'installer-signed-by', manifestThumbprint: THUMBPRINT, thumbprint: THUMBPRINT });
    const result = run(['verify', '--package', makePackage().dir, '--signature', signature]);
    expect(result.code).toBe(3);
    expect(result.out).toContain('not told which migrations this database has applied');
  });

  it('finds an interrupted apply whatever package the next attempt is for', () => {
    // The defect this pins: with the journal inside `Updates\<version>`, a machine that stopped inside `migrating` on 0.2.0 would leave its record where
    // an attempt at 0.3.0 never looks - and the gate would not stop that attempt either, because the installation still reports 0.2.0. So the second
    // package runs every phase again over a half-migrated database. One journal per installation is what makes the interrupted state findable.
    const scratch = tmpDir('apply-default');
    const programData = path.join(scratch, 'ProgramData');
    const installation = makeInstallation('0.1.0');
    const configuration = makeConfiguration(TRUST_FILE_BODY, { installedVersion: '0.1.0' });
    const signature = writeJson(scratch, 'apply-signature.json', { kind: 'installer-signed-by', manifestThumbprint: THUMBPRINT, thumbprint: THUMBPRINT });
    const migrations = writeJson(scratch, 'apply-migrations.json', [...SET_ONE]);
    const journal = path.join(programData, 'Kelancare', 'apply-journal.json');
    fs.mkdirSync(path.dirname(journal), { recursive: true });
    fs.writeFileSync(journal, JSON.stringify({ package_version: '0.2.0', entries: [
      { phase: 'backing_up', state: 'done', at: '2026-12-28T20:00:00.000Z', exit_code: 0 },
      { phase: 'stopping', state: 'done', at: '2026-12-28T20:01:00.000Z', exit_code: 0 },
      { phase: 'replacing', state: 'done', at: '2026-12-28T20:02:00.000Z', exit_code: 0 },
      { phase: 'migrating', state: 'started', at: '2026-12-28T20:03:00.000Z' },
    ] }));

    // A different package, and one the gate accepts: 0.3.0 over an installation reporting 0.1.0.
    const next = makePackage({ manifest: manifestFor({ version: '0.3.0' }) });
    const previous = process.env.ProgramData;
    process.env.ProgramData = programData;
    try {
      const result = run(['apply', '--package', next.dir, '--installation', installation, '--configuration', configuration,
        '--signature', signature, '--migrations', migrations, '--driver', path.join(scratch, 'never-run.ps1')]);
      expect(result.code).toBe(5);
      expect(result.out).toContain('the previous apply stopped in migrating');
      expect(result.out).toContain('restore');
    } finally {
      if (previous === undefined) delete process.env.ProgramData;
      else process.env.ProgramData = previous;
    }
  });

  it('passes a PowerShell driver its package as -Package, and anything else as --package', () => {
    // The driver's arguments are bound by PowerShell, not by this file: `--package` is this file's own spelling for its own flags, and whether a host's
    // parser reads a double-dash token as a parameter is not something a Linux test can establish. `-Package` is the form PowerShell documents, so a
    // `.ps1` driver gets that one and a fixture or a compiled driver keeps the argv it always had.
    const ps = driverInvocation('C:\\Program Files\\Kelancare\\Host\\app\\deploy\\windows\\update\\apply-update.ps1', 'migrating', 'C:\\ProgramData\\Kelancare\\Updates\\0.3.0');
    expect(ps.file).toBe('powershell');
    expect(ps.args.slice(-2)).toEqual(['-Package', 'C:\\ProgramData\\Kelancare\\Updates\\0.3.0']);
    expect(ps.args).toContain('migrating');
    expect(ps.args).not.toContain('--package');
    // Everything else is started as itself, with the argv a fixture reads.
    expect(driverInvocation('/tmp/fixture-driver', 'migrating', '/tmp/pkg')).toEqual({ file: '/tmp/fixture-driver', args: ['migrating', '--package', '/tmp/pkg'] });
  });

  it('refuses a command it does not know, with the usage on one line', () => {
    // `apply` is a command since slice 2, so this uses one that is not: rollback is slice 3 and is not built.
    const result = run(['rollback']);
    expect(result.code).toBe(3);
    expect(result.out.startsWith('REFUSED  usage: kelancare-update verify')).toBe(true);
  });

  it('refuses a --free-bytes that is not a number', () => {
    const result = run(['verify', '--package', makePackage().dir, '--free-bytes', 'plenty']);
    expect(result.code).toBe(3);
    expect(result.out).toContain('--free-bytes needs a number');
  });
});
