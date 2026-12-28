/**
 * 079 (WP-06 slice 1, task 4): the command's three exit codes, and the one line it prints for each.
 *
 * The point of the split is asserted here rather than described: a forged package is `4`, a machine that cannot take a good
 * package is `3`, and a caller that reads only "non-zero" would conflate them. Each case also checks the line, because the line
 * is what the person in front of the machine sees.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

import { main, parseArgs, verify, type VerifyDeps } from '../../src/cli/update/cli';
import { readManifest, sha256OfFile } from '../../src/cli/update/manifest';

let directory = '';

const packageWith = (over: Record<string, unknown> = {}, installer: Buffer | null = Buffer.from('MZ installer')) => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'kelancare-cli-'));
  const installerPath = path.join(directory, 'KelanCare-Setup-0.2.0.exe');
  if (installer) fs.writeFileSync(installerPath, installer);
  fs.writeFileSync(path.join(directory, 'manifest.json'), JSON.stringify({
    product: 'kelancare', version: '0.2.0',
    schema: { from: [['20261221150000_challenges']], to: '20261230090000_inventory' },
    trust_epoch: 1,
    installer: { file: 'KelanCare-Setup-0.2.0.exe', sha256: installer ? sha256OfFile(installerPath) : 'a'.repeat(64) },
    released_at: '2026-12-30T09:00:00Z',
    ...over,
  }));
  fs.writeFileSync(path.join(directory, 'manifest.json.sig'), 'a pkcs7 blob');
  return directory;
};

const trustFile = (epoch = 1): string => {
  const file = path.join(directory, 'update-trust.json');
  fs.writeFileSync(file, JSON.stringify({ epoch, certificate_thumbprints: ['AABBCC'], require_signature: true }));
  return file;
};

/** Windows answers: the manifest verifies, then the installer is Valid and signed by the listed certificate. */
const goodRun = async (_file: string, args: string[]) => {
  const command = args.join(' ');
  if (command.includes('SignedCms')) return { code: 0, stdout: 'OK', stderr: '' };
  return { code: 0, stdout: 'STATUS=Valid\nTHUMBPRINT=AABBCC', stderr: '' };
};

const deps = (over: Partial<VerifyDeps> = {}): VerifyDeps => ({
  run: goodRun,
  facts: async () => ({ installedVersion: '0.1.0', appliedMigrations: ['20261221150000_challenges'], freeBytes: 40 * 1024 ** 3 }),
  installRoot: directory,
  trustPath: trustFile(),
  ...over,
});

afterEach(() => {
  if (directory) fs.rmSync(directory, { recursive: true, force: true });
  directory = '';
});

it('accepts a signed, trusted, applicable package', async () => {
  const dir = packageWith();
  expect(await verify(dir, deps())).toEqual({ exitCode: 0, line: 'the update package is signed, trusted, and this installation can take it' });
});

it('answers 4 for a package that is not what it says it is', async () => {
  const dir = packageWith({}, null);
  const answer = await verify(dir, deps());
  expect(answer.exitCode).toBe(4);
  expect(answer.line).toBe('the update package does not contain the installer its manifest names');
});

it('answers 3, not 4, for a good package on a machine with no certificate configured', async () => {
  const dir = packageWith();
  const answer = await verify(dir, deps({ trustPath: path.join(directory, 'absent.json') }));
  expect(answer).toEqual({ exitCode: 3, line: 'no signing certificate is configured on this machine, so no update can be applied' });
});

it('answers 3 for a good package that is for another product', async () => {
  const dir = packageWith({ product: 'otherclinic' });
  const answer = await verify(dir, deps());
  expect(answer.exitCode).toBe(3);
  expect(answer.line).toBe('the update package is for otherclinic 0.2.0, and this installation is kelancare 0.1.0');
});

it('answers 3 when the installation cannot say which version it is', async () => {
  const dir = packageWith();
  const answer = await verify(dir, deps({ facts: async () => null }));
  expect(answer).toEqual({ exitCode: 3, line: 'this installation does not record which version it is, so no update can be checked against it' });
});

/**
 * The reviewer's property, asserted rather than described: on a package that fails its signature, the machine is never read.
 * `facts` throws if it is called at all, so a refactor that moved the machine step above the signature step fails here instead of
 * quietly reading a database on behalf of a package nobody has vouched for.
 */
it('never reads the machine before a package has passed its signatures', async () => {
  const dir = packageWith();
  let factsCalled = false;
  const answer = await verify(dir, deps({
    trustPath: path.join(directory, 'absent.json'),
    facts: async () => {
      factsCalled = true;
      return { installedVersion: '0.1.0', appliedMigrations: [], freeBytes: 0 };
    },
  }));
  expect(answer.exitCode).toBe(3);
  expect(factsCalled).toBe(false);
});

it('answers 3, with its own sentence, when the database cannot be read at all', async () => {
  const dir = packageWith();
  const answer = await verify(dir, deps({ facts: async () => { throw new Error('connect ECONNREFUSED 127.0.0.1:5433'); } }));
  expect(answer).toEqual({ exitCode: 3, line: 'this installation could not be read, so no update can be checked against it' });
});

it('answers 4, not a crash, when PowerShell itself cannot be started', async () => {
  const dir = packageWith();
  const answer = await verify(dir, deps({ run: async () => { throw new Error('spawn powershell.exe ENOENT'); } }));
  expect(answer).toEqual({ exitCode: 4, line: 'the update package could not be checked, and a package this machine cannot check is one it will not apply' });
});

it('can only ever return 0, 3 or 4 - an exception becomes one of them rather than a bare 1', async () => {
  const dir = packageWith();
  const written: string[] = [];
  const spy = jest.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
    written.push(String(chunk));
    return true;
  });
  try {
    expect(await main(['verify', '--package', dir], deps({ facts: async () => { throw new Error('no database'); } }))).toBe(3);
    expect(written).toHaveLength(1);
    written.length = 0;
    expect(await main(['verify', '--package', dir], deps({ run: async () => { throw new Error('no powershell'); } }))).toBe(4);
    expect(written).toHaveLength(1);
  } finally {
    spy.mockRestore();
  }
});

it('prints exactly one line and returns its code, for each of the three answers', async () => {
  const dir = packageWith();
  const written: string[] = [];
  const spy = jest.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
    written.push(String(chunk));
    return true;
  });
  try {
    const code = await main(['verify', '--package', dir], deps());
    expect(code).toBe(0);
    expect(written).toHaveLength(1);
    expect(written[0].endsWith('\n')).toBe(true);
    expect(written[0].split('\n')).toHaveLength(2);

    written.length = 0;
    const refused = await main(['verify', '--package', dir], deps({ trustPath: path.join(directory, 'absent.json') }));
    expect(refused).toBe(3);
    expect(written).toHaveLength(1);

    written.length = 0;
    const wrong = await main(['verify', '--package', dir], deps({ facts: async () => null }));
    expect(wrong).toBe(3);
    expect(written).toHaveLength(1);
  } finally {
    spy.mockRestore();
  }
});

it('answers 4 with one line for a call it cannot read, rather than guessing what was meant', async () => {
  const written: string[] = [];
  const spy = jest.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
    written.push(String(chunk));
    return true;
  });
  try {
    expect(await main(['verify'])).toBe(4);
    expect(written).toEqual([expect.stringContaining('kelancare-update verify --package <directory>')]);
    written.length = 0;
    expect(await main(['verify', '--package', '/tmp/x', '--apply'])).toBe(4);
    expect(written).toEqual([expect.stringContaining('unknown argument --apply')]);
  } finally {
    spy.mockRestore();
  }
});

it('reads the flags it knows and nothing else', () => {
  expect(parseArgs(['verify', '--package', 'C:\\Updates\\0.2.0'])).toEqual({ command: 'verify', packageDirectory: 'C:\\Updates\\0.2.0' });
  expect(parseArgs(['verify'])).toEqual({ command: 'verify', packageDirectory: undefined });
  expect(() => parseArgs(['verify', '--force'])).toThrow('unknown argument --force');
});

it('keeps the manifest bytes it hands to the signature check', () => {
  const dir = packageWith();
  const read = readManifest(dir);
  expect(read.ok).toBe(true);
  if (read.ok) expect(read.package.manifestPath).toBe(path.join(dir, 'manifest.json'));
});
