/**
 * 079 (WP-06 slice 1, task 4): the whole gate, one case per row of the acceptance table, plus the two properties that make the answer usable -
 * one line on stdout (B3) and a code that tells "this machine is not ready" from "this package must not be trusted" (B4).
 */
import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';

import { driverInvocation, main, verify, type CommandDeps, type VerifyInputs } from '../../src/cli/update/cli';
import { manifestDigest } from '../../src/cli/update/manifest';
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

  // The verdict the driver writes carries the digest of the manifest it was computed over, and the gate recomputes it from the package it was handed.
  // These cases therefore have to say which package their verdict belongs to - which is the whole point of the field.
  const digestOf = (packageDir: string): string => {
    const digest = manifestDigest(packageDir);
    if (!digest.ok) throw new Error(`the fixture package at ${packageDir} has no readable manifest`);
    return digest.sha256;
  };

  const run = async (argv: string[], deps?: CommandDeps): Promise<{ code: number; out: string }> => {
    const write = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    try {
      const code = await main(argv, deps);
      return { code, out: write.mock.calls.map((call) => String(call[0])).join('') };
    } finally {
      write.mockRestore();
    }
  };

  it('answers 0 and one line for an accepted package', async () => {
    const scratch = tmpDir('cli');
    const pkg = makePackage();
    const signature = writeJson(scratch, 'signature.json', { kind: 'installer-signed-by', manifestThumbprint: THUMBPRINT, thumbprint: THUMBPRINT, manifestSha256: digestOf(pkg.dir) });
    const migrations = writeJson(scratch, 'migrations.json', SET_ONE);
    const result = await run([
      'verify',
      '--package',
      pkg.dir,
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

  it('refuses rather than guessing when it was not told what the signature check found', async () => {
    const result = await run(['verify', '--package', makePackage().dir]);
    expect(result.code).toBe(3);
    expect(result.out).toBe('REFUSED  the update gate was not told what the signature check found, so nothing can be verified\n');
  });

  it("refuses a signature verdict obtained for another package's manifest", async () => {
    // The replay: a genuine verdict, produced for a package that really was signed by the trusted key, written to a file and handed to the gate beside a
    // package whose manifest was never signed at all. Every field in the verdict is true - of the other package. The digest is the only thing that makes
    // the verdict a statement about the bytes in front of it, and this case fails if that check is taken out.
    const scratch = tmpDir('replay');
    const genuine = makePackage();
    const other = makePackage({ manifest: manifestFor({ version: '0.4.0' }) });
    const signature = writeJson(scratch, 'signature.json', { kind: 'installer-signed-by', manifestThumbprint: THUMBPRINT, thumbprint: THUMBPRINT, manifestSha256: digestOf(genuine.dir) });
    const migrations = writeJson(scratch, 'migrations.json', SET_ONE);
    expect(digestOf(genuine.dir)).not.toBe(digestOf(other.dir));
    const result = await run(['verify', '--package', other.dir, '--installation', makeInstallation('0.1.0'),
      '--configuration', makeConfiguration(TRUST_FILE_BODY, { installedVersion: '0.1.0' }), '--signature', signature, '--migrations', migrations]);
    expect(result.code).toBe(4);
    expect(result.out).toBe("REFUSED  the signature verdict was computed over a different manifest, so it says nothing about this package's\n");
  });

  it('refuses a package with no manifest by its own refusal, not by the signature binding', async () => {
    // `test-gate-room.ps1` builds a manifest-less package on purpose, because the room rows do not need one. A binding that refused first would answer a
    // package with no manifest with a sentence about digests, and would put the room-row instrument behind a refusal it was never testing (#1096 review).
    // The verdict here carries no digest, which is what `verify-update.ps1` writes when there is no manifest to hash.
    const scratch = tmpDir('no-manifest');
    const pkg = makePackage();
    fs.rmSync(path.join(pkg.dir, 'manifest.json'));
    const signature = writeJson(scratch, 'signature.json', { kind: 'installer-signed-by', manifestThumbprint: THUMBPRINT, thumbprint: THUMBPRINT });
    const migrations = writeJson(scratch, 'migrations.json', SET_ONE);
    const result = await run(['verify', '--package', pkg.dir, '--installation', makeInstallation('0.1.0'),
      '--configuration', makeConfiguration(TRUST_FILE_BODY, { installedVersion: '0.1.0' }), '--signature', signature, '--migrations', migrations]);
    expect(result.code).toBe(4);
    expect(result.out).toBe('REFUSED  the update package has no manifest.json, so there is nothing to verify\n');
  });

  it('refuses rather than guessing when it was not told the applied migrations', async () => {
    const scratch = tmpDir('cli');
    const pkg = makePackage();
    const signature = writeJson(scratch, 'signature.json', { kind: 'installer-signed-by', manifestThumbprint: THUMBPRINT, thumbprint: THUMBPRINT, manifestSha256: digestOf(pkg.dir) });
    const result = await run(['verify', '--package', pkg.dir, '--signature', signature]);
    expect(result.code).toBe(3);
    expect(result.out).toContain('not told which migrations this database has applied');
  });

  it('finds an interrupted apply whatever package the next attempt is for', async () => {
    // The defect this pins: with the journal inside `Updates\<version>`, a machine that stopped inside `migrating` on 0.2.0 would leave its record where
    // an attempt at 0.3.0 never looks - and the gate would not stop that attempt either, because the installation still reports 0.2.0. So the second
    // package runs every phase again over a half-migrated database. One journal per installation is what makes the interrupted state findable.
    const scratch = tmpDir('apply-default');
    const programData = path.join(scratch, 'ProgramData');
    const installation = makeInstallation('0.1.0');
    const configuration = makeConfiguration(TRUST_FILE_BODY, { installedVersion: '0.1.0' });
    const next = makePackage({ manifest: manifestFor({ version: '0.3.0' }) });
    const signature = writeJson(scratch, 'apply-signature.json', { kind: 'installer-signed-by', manifestThumbprint: THUMBPRINT, thumbprint: THUMBPRINT, manifestSha256: digestOf(next.dir) });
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
    const previous = process.env.ProgramData;
    process.env.ProgramData = programData;
    try {
      const result = await run(['apply', '--package', next.dir, '--installation', installation, '--configuration', configuration,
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

  it('refuses a command it does not know, with the usage on one line', async () => {
    // `apply` is a command since slice 2, so this uses one that is not: rollback is slice 3 and is not built.
    const result = await run(['rollback']);
    expect(result.code).toBe(3);
    expect(result.out.startsWith('REFUSED  usage: kelancare-update verify')).toBe(true);
  });

  it('refuses a --free-bytes that is not a number', async () => {
    const result = await run(['verify', '--package', makePackage().dir, '--free-bytes', 'plenty']);
    expect(result.code).toBe(3);
    expect(result.out).toContain('--free-bytes needs a number');
  });

  // #1075: the usage advertised `fence` while `main` refused it, because the binary answered that verb before it called `main`. Two dispatchers is one more
  // than can be kept in step, and a case that called `main(['fence'])` would have asserted the wrong behaviour.
  it('answers the fence with the fence\'s own line and code, whichever way it went (#1075)', async () => {
    const stopped = { code: 0 as const, line: 'STOPPED  the clinic is stopped on this machine, and every service answered STOPPED' };
    const refused = { code: 3 as const, line: 'STOPPED  the clinic could not be stopped, so nothing may be replaced: clinic-api is RUNNING' };
    for (const outcome of [stopped, refused]) {
      const fence = jest.fn(async () => outcome);
      expect(await run(['fence'], { fence })).toEqual({ code: outcome.code, out: `${outcome.line}\n` });
      expect(fence).toHaveBeenCalledTimes(1);
    }
  });

  it('never reaches the fence for another verb: only `fence` stops a clinic (#1075)', async () => {
    const fence = jest.fn(async () => ({ code: 0 as const, line: 'STOPPED  a verb that is not the fence stopped the clinic' }));
    for (const argv of [['verify'], ['apply'], ['rollback'], []]) expect((await run(argv, { fence })).code).toBe(3);
    expect(fence).not.toHaveBeenCalled();
  });

  it('knows every verb its own usage advertises, and no usage line is a verb it refuses (#1075)', async () => {
    const fence = async () => ({ code: 0 as const, line: 'STOPPED  stubbed' });
    const usage = (await run(['rollback'], { fence })).out;
    // Read from the usage as it is printed, so a fourth verb added to the text and not to the dispatcher is refused here without this list being edited.
    const advertised = [...usage.matchAll(/kelancare-update (\w+)/g)].map((match) => match[1]);
    expect(advertised).toEqual(expect.arrayContaining(['verify', 'apply', 'fence']));
    for (const verb of advertised) expect((await run([verb], { fence })).out).not.toMatch(/^REFUSED {2}usage:/);
  });
});

/**
 * The program itself, started the way the apply driver starts it. `main` returning the right number is half the contract: `apply-update.ps1` and
 * `verify-update.ps1` read an exit code and a line from a process, and between `main` and that process is the entry point these cases run.
 */
describe('the binary (#1075)', () => {
  const CLI = path.resolve(__dirname, '../../src/cli/update/cli.ts');
  const start = (argv: string[]): { code: number | null; out: string; err: string } => {
    const child = spawnSync(process.execPath, [require.resolve('tsx/cli'), CLI, ...argv], { encoding: 'utf8', timeout: 60_000 });
    return { code: child.status, out: child.stdout, err: child.stderr };
  };

  it('refuses a verb it does not know with exit 3 and the usage', () => {
    const child = start(['rollback']);
    expect(child.code).toBe(3);
    expect(child.out.startsWith('REFUSED  usage: kelancare-update verify')).toBe(true);
  });

  it('turns an unexpected fault into one line and exit 4, never a stack trace and exit 1 (B3)', () => {
    // A verdict that gets past the binding and is not a verdict: its digest names this package, and its thumbprint is a number, which throws inside the
    // trust comparison - as unexpected as a fault gets here. (A `null` verdict no longer reaches the decision: the binding refuses it by name first.)
    // An entry point that does not wait for the command loses this one to an unhandled rejection.
    const scratch = tmpDir('cli-binary');
    const pkg = makePackage();
    const signature = path.join(scratch, 'signature.json');
    const migrations = path.join(scratch, 'migrations.json');
    const digest = manifestDigest(pkg.dir);
    if (!digest.ok) throw new Error('the fixture package has no readable manifest');
    fs.writeFileSync(signature, JSON.stringify({ kind: 'installer-signed-by', manifestThumbprint: 123, thumbprint: 123, manifestSha256: digest.sha256 }));
    fs.writeFileSync(migrations, JSON.stringify(SET_ONE));
    const child = start(['verify', '--package', pkg.dir, '--installation', makeInstallation('0.1.0'),
      '--configuration', makeConfiguration(TRUST_FILE_BODY, { installedVersion: '0.1.0' }), '--signature', signature, '--migrations', migrations]);
    expect({ code: child.code, err: child.err }).toEqual({ code: 4, err: '' });
    expect(child.out).toMatch(/^REFUSED {2}the update gate could not finish checking this package: [^\n]+\n$/);
  });

  // Not on Windows, and that is the point rather than a gap: there the real verb asks the service control manager to stop this machine's clinic, and a
  // test suite must not be able to do that to the machine it runs on. The lane that applies an update runs it for real.
  (process.platform === 'win32' ? it.skip : it)('gives the fence the same line and code as main does', async () => {
    const child = start(['fence']);
    const write = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    let code: number;
    let out: string;
    try {
      code = await main(['fence']);
      out = write.mock.calls.map((call) => String(call[0])).join('');
    } finally {
      write.mockRestore();
    }
    expect({ code: child.code, out: child.out }).toEqual({ code, out });
    expect(child.out).toContain('this is not Windows: nothing was touched');
  });
});
