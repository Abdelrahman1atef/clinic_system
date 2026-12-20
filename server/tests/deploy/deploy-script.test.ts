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
// On Windows, System32\bash.exe is the WSL launcher and can shadow Git Bash in PATH even when WSL
// has no runnable distro. Pin the installed Git Bash so these shell-script contract tests run on both OSes.
const BASH = process.platform === 'win32'
  ? [process.env.BASH, path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe')]
    .find((candidate) => candidate && fs.existsSync(candidate)) ?? 'bash'
  : 'bash';
const posix = (p: string): string => (process.platform === 'win32' ? p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_m, d: string) => `/${d.toLowerCase()}`) : p);

let tmp: string;
let envFile: string;
let deployDir: string;

const fakeDocker = `#!/usr/bin/env bash
echo "$*" >> "$FAKE_LOG"
if [ -n "\${FAIL_MATCH:-}" ] && echo "$*" | grep -qE "$FAIL_MATCH"; then exit 1; fi
case " $* " in
  *" ps "*) echo backup ;;
  *" config --services "*) [ -n "\${FAKE_SERVICES:-}" ] && printf '%s\\n' $FAKE_SERVICES ;;
  *" migrate node -e "*) [ -n "\${FAKE_MIGRATIONS:-}" ] && echo "migrations:$FAKE_MIGRATIONS" ;;
esac
exit 0
`;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-sh-'));
  deployDir = path.join(tmp, 'deploy');
  fs.mkdirSync(path.join(deployDir, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(deployDir, 'secrets'), { recursive: true });
  fs.copyFileSync(SCRIPT, path.join(deployDir, 'scripts', 'deploy.sh'));
  fs.writeFileSync(path.join(deployDir, 'secrets', 'platform-master-key.json'), '{"fixture":true}\n');
  fs.writeFileSync(path.join(deployDir, 'compose.yaml'), 'services: {}\n');
  envFile = path.join(deployDir, '.env');
  fs.writeFileSync(envFile, 'IMAGE_TAG=v1\nOBSERVABILITY=false\n');
  const bin = path.join(tmp, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'docker'), fakeDocker, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'sleep'), '#!/usr/bin/env bash\nexit 0\n', { mode: 0o755 });
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

let runSeq = 0;
type Run = { status: number | null; stderr: string; calls: string[]; log: string; tag: string | undefined };
const run = (extraEnv: Record<string, string> = {}, args = ''): Run => {
  const bin = posix(path.join(tmp, 'bin'));
  // #21: every run owns its log file. The fake docker appends to whatever `FAKE_LOG` names, so one shared file meant a
  // second `run()` in the same test read the first run's calls as its own - and two call sites truncated the file by hand
  // to work around it. The assertion that failed intermittently was reading another run's state, not its own.
  const runLog = path.join(tmp, `docker-${(runSeq += 1)}.log`);
  fs.writeFileSync(runLog, '');
  const result = spawnSync(BASH, ['-c', `PATH="${bin}:$PATH" bash "${posix(path.join(deployDir, 'scripts', 'deploy.sh'))}" v2 ${args}`], {
    env: { ...process.env, FAKE_LOG: posix(runLog), ...extraEnv },
    encoding: 'utf8',
  });
  const calls = fs.readFileSync(runLog, 'utf8').split('\n').filter(Boolean);
  return { status: result.status, stderr: result.stderr, calls, log: runLog, tag: /^IMAGE_TAG=(.*)$/m.exec(fs.readFileSync(envFile, 'utf8'))?.[1] };
};
/**
 * #21: a failure about calls carries the calls and the script's stderr, so a red log explains itself instead of sending
 * someone back to the script - and it carries the run's own log file name. Today one list is one run's, but a printed list
 * with no run on it reads exactly like a single plausible run even when a later edit adds a second `run()` to the test, which
 * is the mutant that started this. The name is the run number `run()` handed the file, so two runs print two names.
 */
const show = (r: Run) =>
  `\nrun ${path.basename(r.log)} (${r.calls.length} calls):\n  ${r.calls.join('\n  ') || '(none)'}\nstderr:\n${r.stderr || '(empty)'}`;

// #21: Jest's `expect` takes no message argument (that is Vitest's API), so the context a red needs comes from these
// three instead: each one names what was expected and then prints the calls the script actually made and its stderr.
const check = (r: Run, what: string, ok: boolean) => {
  if (!ok) throw new Error(`expected ${what}${show(r)}`);
};
const expectCall = (r: Run, needle: string | RegExp) => {
  const at = index(r.calls, needle);
  if (at < 0) throw new Error(`expected the script to call ${String(needle)}; it did not${show(r)}`);
  return at;
};
const expectNoCall = (r: Run, needle: string | RegExp) => {
  const at = index(r.calls, needle);
  if (at >= 0) throw new Error(`expected the script not to call ${String(needle)}; it did, at #${at}${show(r)}`);
};
const index = (calls: string[], needle: string | RegExp) => calls.findIndex((c) => (typeof needle === 'string' ? c.includes(needle) : needle.test(c)));

describe('deploy.sh (REL-02)', () => {
  it('pulls (the backup image too), starts the backup, takes a backup, migrates, and only then brings the API up and waits for it', () => {
    const r = run();
    expect(r.status).toBe(0);
    // D3 P6: the backup image is pulled with the others - nothing is built on the host.
    check(r, 'a pull of migrate, api, web and backup', r.calls.some((c) => / pull migrate api web backup$/.test(c)));
    expectNoCall(r, ' build backup'); // (`up -d --no-build backup` is not a build)
    const order = ['pull', 'up -d --no-build backup', 'exec -T backup /backup.sh', 'run --rm --no-deps migrate', '--wait'].map((n) => index(r.calls, n));
    // #21: the index of each step, named. `-1` in the list is the step that never ran; a smaller number after a larger one
    // is a step out of order. Both are checked through `check` so a red prints the list it got.
    check(r, `each of pull, backup up, backup, migrate and --wait to be called (index -1 means it never ran); got [${order.join(', ')}]`, order.every((i) => i >= 0));
    const ascending = [...order].sort((a, b) => a - b);
    check(
      r,
      `the deploy steps to run in this order (got [${order.join(', ')}], in call order [${ascending.join(', ')}])`,
      ascending.every((value, i) => value === order[i]),
    );
    check(r, 'up -d --no-build --wait --wait-timeout 120 api', r.calls.some((c) => /up -d --no-build --wait --wait-timeout 120 api$/.test(c)));
    expect(r.tag).toBe('v2');
    expect(fs.readFileSync(path.join(deployDir, '.release-previous'), 'utf8')).toBe('v1');
  });

  it('a failed image pull stops the deploy before anything changes, and puts the old tag back', () => {
    const r = run({ FAIL_MATCH: ' pull ' });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/image pull failed/);
    expectNoCall(r, 'run --rm --no-deps migrate');
    expect(r.tag).toBe('v1');
  });

  it('ALLOW_LOCAL_IMAGES=true lets a local-only tag go on, and lets Compose build', () => {
    const r = run({ FAIL_MATCH: ' pull ', ALLOW_LOCAL_IMAGES: 'true' });
    expect(r.status).toBe(0);
    check(r, 'up -d api without --no-build (a build on this host)', r.calls.some((c) => /up -d .*api$/.test(c) && !c.includes('--no-build')));
    // D3 P6: a local-only tag builds the backup image on this host.
    expectCall(r, ' build backup');
  });

  it('#208: the local-images path never expands an empty BUILD_FLAGS bare, which bash 3.2 reads as an unbound variable', () => {
    // Behaviour: on the local-images path `compose up` gets no flag at all, which is what the array being empty means. A "fix" that set
    // BUILD_FLAGS=(--build) would make the construct safe and silently turn a deploy that uses the images already on the host into a rebuild,
    // so that is pinned here.
    const r = run({ FAIL_MATCH: ' pull ', ALLOW_LOCAL_IMAGES: 'true' });
    expect(r.status).toBe(0);
    for (const call of r.calls.filter((c) => /^up -d /.test(c))) expect(call).not.toContain('--no-build');
    expect(r.calls.filter((c) => c.includes('  '))).toEqual([]);

    // And the construct itself. An empty array expanded under `set -u` is an unbound variable before bash 4.4, and macOS ships 3.2.57 as
    // /bin/bash - but no bash on this host is 3.2, so the behaviour cannot be demonstrated here. The check is therefore on the script's own
    // text, which is the only place the construct exists, and it names the line it found. It goes red on the code before this change.
    //
    // The rule forbids the **unguarded** expansion rather than pinning one guarded spelling: `${BUILD_FLAGS[@]+"${BUILD_FLAGS[@]}"}` and
    // `${BUILD_FLAGS[@]:-}` are both correct and both bash-3.2-safe, and a rule that only accepted the first would fail a change that is
    // right - which teaches the next person to weaken the rule. So every guarded form is removed from the text first, and anything still
    // expanding `${BUILD_FLAGS[@]}` afterwards is the bare form, quoted or not.
    const GUARDED = /\$\{BUILD_FLAGS\[@\]\+"\$\{BUILD_FLAGS\[@\]\}"\}|\$\{BUILD_FLAGS\[@\]:-\}/g;
    const bare = fs
      .readFileSync(SCRIPT, 'utf8')
      .replace(GUARDED, '')
      .split('\n')
      .map((line, i) => ({ line: i + 1, text: line }))
      .filter(({ text }) => text.includes('${BUILD_FLAGS[@]}') || text.includes('${BUILD_FLAGS[@]}"') || /\$\{BUILD_FLAGS\[@\](?!\+|:)/.test(text))
      .map(({ line, text }) => `deploy.sh:${line}: ${text.trim()}`);
    expect(bare).toEqual([]);
  });

  it('D3 P6: an empty tag and latest are refused before anything runs', () => {
    for (const tag of ['', 'latest']) {
      const bin = posix(path.join(tmp, 'bin'));
      // #21: its own log too - the two iterations of this loop are two runs.
      const refusalLog = path.join(tmp, `docker-refusal-${(runSeq += 1)}.log`);
      fs.writeFileSync(refusalLog, '');
      const result = spawnSync(BASH, ['-c', `PATH="${bin}:$PATH" bash "${posix(path.join(deployDir, 'scripts', 'deploy.sh'))}" "${tag}"`], {
        env: { ...process.env, FAKE_LOG: posix(refusalLog) },
        encoding: 'utf8',
      });
      expect(result.status).toBe(1);
      expect(fs.readFileSync(refusalLog, 'utf8')).toBe('');
      expect(/^IMAGE_TAG=(.*)$/m.exec(fs.readFileSync(envFile, 'utf8'))?.[1]).toBe('v1');
    }
  });

  it('D3 P6: the release revision is read from the pulled image label, and a deploy needs no git checkout', () => {
    const r = run();
    check(
      r,
      'an image inspect of ghcr.io/abdelrahman1atef/clinic-api:v2 reading org.opencontainers.image.revision',
      r.calls.some((c) => c.startsWith('image inspect') && c.includes('org.opencontainers.image.revision') && c.includes('ghcr.io/abdelrahman1atef/clinic-api:v2')),
    );
    const registry = run({ IMAGE_REGISTRY: 'registry.example.com/team' });
    check(
      registry,
      'an image inspect of registry.example.com/team/clinic-api:v2',
      registry.calls.some((c) => c.startsWith('image inspect') && c.includes('registry.example.com/team/clinic-api:v2')),
    );
  });

  it('a failed backup before the migration stops the deploy: no migration, the old tag back', () => {
    const r = run({ FAIL_MATCH: 'exec -T backup /backup.sh' });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/pre-deploy backup failed/);
    expectNoCall(r, 'run --rm --no-deps migrate');
    expect(r.tag).toBe('v1');
  });

  it('an API that does not become healthy starts the previous release again and fails the script (C7-11)', () => {
    const r = run({ FAIL_MATCH: 'wait-timeout 120 api$' });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/did not become healthy/);
    expect(r.stderr).toMatch(/starting the previous release \(v1\) again/);
    // D3 live check: the backup service moved to the new tag first, so it comes back with the API and the proxy.
    check(r, 'up -d --no-build --wait --wait-timeout 120 backup api web (the previous release back up)', r.calls.some((c) => /up -d --no-build --wait --wait-timeout 120 backup api web$/.test(c)));
    expect(r.tag).toBe('v1');
  });

  // D3 live check: on a fresh host with the bundled database nothing started Postgres before the backup ("could not translate host name").
  it('starts the bundled Postgres and Redis before the backup when the project has them, and not with a managed database', () => {
    const bundled = run({ FAKE_SERVICES: 'postgres redis api web backup migrate' });
    expect(bundled.status).toBe(0);
    const up = expectCall(bundled, /up -d --wait postgres redis$/);
    const backup = expectCall(bundled, 'exec -T backup /backup.sh');
    check(bundled, `the bundled services to start before the backup (start at #${up}, backup at #${backup})`, up < backup);
    // #21: this is the assertion that failed intermittently, reading a log shared with the `bundled` run above. It now
    // reads this run's own log, and if it ever fails the message prints the calls this run made.
    const managed = run();
    expectNoCall(managed, /up -d --wait postgres redis$/);
  });

  // D3 live check: the very first deploy has no database to dump and no backup role yet (the migration creates it). The skip is a flag of
  // that one run, refused on a database that already holds migrations, and impossible to leave switched on.
  describe('--first-deploy', () => {
    it('on an empty database skips the backup with a WARNING on stderr, and still migrates', () => {
      const r = run({ FAKE_MIGRATIONS: 'absent' }, '--first-deploy');
      expect(r.status).toBe(0);
      expect(r.stderr).toMatch(/WARNING: --first-deploy - NO backup/);
      expectNoCall(r, 'exec -T backup /backup.sh');
      expectCall(r, /run --rm --no-deps -T migrate node -e .*_prisma_migrations/);
      expectCall(r, /^.*run --rm --no-deps migrate$/);
    });

    it('on a database that already has migrations aborts: no backup skipped, no migration, the old tag back', () => {
      const r = run({ FAKE_MIGRATIONS: 'present' }, '--first-deploy');
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(/--first-deploy refused: the database already holds migrations/);
      expectNoCall(r, /^.*run --rm --no-deps migrate$/);
      expect(r.tag).toBe('v1');
    });

    it('aborts when it cannot tell whether the database is empty - the backup is never skipped on a guess', () => {
      const r = run({}, '--first-deploy');
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(/could not check whether the database is empty/);
      expectNoCall(r, /^.*run --rm --no-deps migrate$/);
    });

    it('without the flag the backup stays mandatory, and no database check is made', () => {
      const ok = run({ FAKE_MIGRATIONS: 'absent' });
      expect(ok.status).toBe(0);
      expectCall(ok, 'exec -T backup /backup.sh');
      expectNoCall(ok, '_prisma_migrations');
      const failed = run({ FAIL_MATCH: 'exec -T backup /backup.sh' });
      expect(failed.status).toBe(1);
      expect(failed.stderr).toMatch(/--first-deploy/);
      expectNoCall(failed, /^.*run --rm --no-deps migrate$/);
    });

    it('FIRST_DEPLOY in the env file or the environment is ignored: the backup is still taken', () => {
      fs.appendFileSync(envFile, 'FIRST_DEPLOY=true\n');
      const r = run({ FIRST_DEPLOY: 'true', FAKE_MIGRATIONS: 'absent' });
      expect(r.status).toBe(0);
      expectCall(r, 'exec -T backup /backup.sh');
      expect(r.stderr).not.toMatch(/WARNING: --first-deploy/);
    });

    it('an unknown flag or a second tag prints the usage', () => {
      const unknownFlag = run({}, '--first-deploy --force');
      check(unknownFlag, 'an unknown flag to be refused with a non-zero exit', unknownFlag.status !== 0);
      const secondTag = run({}, 'v3');
      check(secondTag, 'a second tag to be refused with a non-zero exit', secondTag.status !== 0);
    });
  });
});
