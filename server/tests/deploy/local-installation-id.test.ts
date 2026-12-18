import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * 079 (WP-02 T016-02): an installation that predates the queue namespace gets an id on its next start, and keeps it.
 *
 * The review finding this closes: `env.ts` refuses a local installation without an id, but the id was only written inside `--init` - so upgrading a
 * running clinic left the API unable to boot, with an error pointing at a command that rewrites the installation's secrets while the database volume
 * keeps the old password. `start.sh` now backfills it into the file the installation already has.
 *
 * The property that matters as much as the write is the *once*: an id that changed on every start would strand the queue namespace each time, which is
 * the failure the id exists to prevent. So the second run is the assertion.
 */
const START = path.resolve(__dirname, '../../../deploy/local/start.sh');
const posix = (p: string): string => (process.platform === 'win32' ? p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_m, d: string) => `/${d.toLowerCase()}`) : p);

let tmp: string;

const makeRoot = (envFile: string) => {
  const root = path.join(tmp, 'clinic');
  fs.mkdirSync(path.join(root, 'deploy/secrets'), { recursive: true });
  fs.writeFileSync(path.join(root, 'deploy/.env'), envFile);
  return root;
};

const runStart = (root: string) => {
  // `docker` is faked because the backfill runs before the stack comes up, and the assertion is about the file, not about the containers. The hosts
  // file is supplied so the run reaches as far as it can without touching the machine it runs on.
  const bin = path.join(tmp, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'docker'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const hosts = path.join(tmp, 'hosts');
  fs.writeFileSync(hosts, '127.0.0.1 clinic.local\n');
  return spawnSync('sh', [posix(START), 'clinic.local'], {
    env: { ...process.env, CLINIC_ROOT: posix(root), CLINIC_HOSTS_FILE: posix(hosts), PATH: `${posix(bin)}:${process.env.PATH}` },
    encoding: 'utf8',
  });
};

const idIn = (root: string): string | undefined => {
  const text = fs.readFileSync(path.join(root, 'deploy/.env'), 'utf8');
  return text.split('\n').find((line) => line.startsWith('INSTALLATION_ID='))?.slice('INSTALLATION_ID='.length);
};

const LOCAL_ENV = [
  'DEPLOYMENT_PROFILE=local',
  'CLIENT_URL=https://clinic.local',
  'DATABASE_URL=postgresql://clinic_app:pw@db:5432/clinic',
  'JWT_SECRET=' + 'k'.repeat(44),
].join('\n');

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'installation-id-'));
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('an installation that predates the queue namespace (WP-02 T016-02)', () => {
  it('gets an id on its next start, without being sent to --init', () => {
    const root = makeRoot(`${LOCAL_ENV}\nINSTALLATION_ID=\n`);
    runStart(root);
    expect(idIn(root)).toMatch(/^clinic-[0-9a-f]{8}$/);
  });

  it('keeps the id it has, so a restart does not move the namespace again', () => {
    const root = makeRoot(`${LOCAL_ENV}\nINSTALLATION_ID=\n`);
    runStart(root);
    const first = idIn(root);
    // Without this the test compares `undefined` with `undefined` and passes while nothing was ever written - the difference between "kept" and
    // "never existed", which is the whole point of the case.
    expect(first).toMatch(/^clinic-[0-9a-f]{8}$/);
    runStart(root);
    runStart(root);
    expect(idIn(root)).toBe(first);
  });

  it('backfills a file that has no INSTALLATION_ID line at all', () => {
    // The older shape: the variable was not in `env.local.example` when the installation was created, so there is nothing to replace.
    const root = makeRoot(`${LOCAL_ENV}\n`);
    runStart(root);
    expect(idIn(root)).toMatch(/^clinic-[0-9a-f]{8}$/);
  });

  it('leaves a declared id alone', () => {
    const root = makeRoot(`${LOCAL_ENV}\nINSTALLATION_ID=clinic-4f2a9c1e\n`);
    runStart(root);
    expect(idIn(root)).toBe('clinic-4f2a9c1e');
  });
});
