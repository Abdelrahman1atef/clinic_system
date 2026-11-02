import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * Finish plan D1 (audit REL-02, C7-11, C7-13, C7-14): deploy.sh is run against a fake `docker` that records every call and fails on
 * demand - a failed pull stops the deploy, a backup is taken before the migration, and an API that does not become healthy sends the
 * previous release back up and ends the script with a failure.
 */
const SCRIPT = path.resolve(__dirname, '../../../deploy/scripts/deploy.sh');
const posix = (p: string): string => (process.platform === 'win32' ? p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_m, d: string) => `/${d.toLowerCase()}`) : p);

let tmp: string;
let log: string;
let envFile: string;
let deployDir: string;

const fakeDocker = `#!/usr/bin/env bash
echo "$*" >> "$FAKE_LOG"
if [ -n "\${FAIL_MATCH:-}" ] && echo "$*" | grep -qE "$FAIL_MATCH"; then exit 1; fi
case " $* " in
  *" ps "*) echo backup ;;
esac
exit 0
`;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-sh-'));
  deployDir = path.join(tmp, 'deploy');
  fs.mkdirSync(path.join(deployDir, 'scripts'), { recursive: true });
  fs.copyFileSync(SCRIPT, path.join(deployDir, 'scripts', 'deploy.sh'));
  fs.writeFileSync(path.join(deployDir, 'compose.yaml'), 'services: {}\n');
  envFile = path.join(deployDir, '.env');
  fs.writeFileSync(envFile, 'IMAGE_TAG=v1\nOBSERVABILITY=false\n');
  const bin = path.join(tmp, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'docker'), fakeDocker, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'sleep'), '#!/usr/bin/env bash\nexit 0\n', { mode: 0o755 });
  log = path.join(tmp, 'docker.log');
  fs.writeFileSync(log, '');
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

const run = (extraEnv: Record<string, string> = {}) => {
  const bin = posix(path.join(tmp, 'bin'));
  const result = spawnSync('bash', ['-c', `PATH="${bin}:$PATH" bash "${posix(path.join(deployDir, 'scripts', 'deploy.sh'))}" v2`], {
    env: { ...process.env, FAKE_LOG: posix(log), ...extraEnv },
    encoding: 'utf8',
  });
  const calls = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean);
  return { status: result.status, stderr: result.stderr, calls, tag: /^IMAGE_TAG=(.*)$/m.exec(fs.readFileSync(envFile, 'utf8'))?.[1] };
};
const index = (calls: string[], needle: string | RegExp) => calls.findIndex((c) => (typeof needle === 'string' ? c.includes(needle) : needle.test(c)));

describe('deploy.sh (REL-02)', () => {
  it('pulls, builds and starts the backup, takes a backup, migrates, and only then brings the API up and waits for it', () => {
    const r = run();
    expect(r.status).toBe(0);
    const order = ['pull', 'build backup', 'up -d backup', 'exec -T backup /backup.sh', 'run --rm --no-deps migrate', '--wait'].map((n) => index(r.calls, n));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(r.calls.some((c) => /up -d --no-build --wait --wait-timeout 120 api$/.test(c))).toBe(true);
    expect(r.tag).toBe('v2');
    expect(fs.readFileSync(path.join(deployDir, '.release-previous'), 'utf8')).toBe('v1');
  });

  it('a failed image pull stops the deploy before anything changes, and puts the old tag back', () => {
    const r = run({ FAIL_MATCH: ' pull ' });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/image pull failed/);
    expect(index(r.calls, 'run --rm --no-deps migrate')).toBe(-1);
    expect(r.tag).toBe('v1');
  });

  it('ALLOW_LOCAL_IMAGES=true lets a local-only tag go on, and lets Compose build', () => {
    const r = run({ FAIL_MATCH: ' pull ', ALLOW_LOCAL_IMAGES: 'true' });
    expect(r.status).toBe(0);
    expect(r.calls.some((c) => /up -d .*api$/.test(c) && !c.includes('--no-build'))).toBe(true);
  });

  it('a failed backup before the migration stops the deploy: no migration, the old tag back', () => {
    const r = run({ FAIL_MATCH: 'exec -T backup /backup.sh' });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/pre-deploy backup failed/);
    expect(index(r.calls, 'run --rm --no-deps migrate')).toBe(-1);
    expect(r.tag).toBe('v1');
  });

  it('an API that does not become healthy starts the previous release again and fails the script (C7-11)', () => {
    const r = run({ FAIL_MATCH: 'wait-timeout 120 api$' });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/did not become healthy/);
    expect(r.stderr).toMatch(/starting the previous release \(v1\) again/);
    expect(r.calls.some((c) => /up -d --no-build --wait --wait-timeout 120 api web$/.test(c))).toBe(true);
    expect(r.tag).toBe('v1');
  });
});
