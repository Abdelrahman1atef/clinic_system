/**
 * 079 (WP-06): the loop that makes `clinic-recovery` a service rather than a cron entry.
 *
 * The clock, the shell and the state are handed in, because the interesting behaviour is what happens around a run and none of it can be observed by
 * waiting an hour: a slot missed while the machine was off, a second tick arriving while a run is still going, a rehearsal that may not start because
 * the key is not in the machine, and the two failures in a row that turn "late" into "blocked".
 *
 * The rehearsal writes real files (its workspace, its record) and reads the real target directory, so this suite runs in a temporary tree rather than
 * against the paths a clinic machine has.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

import { resolveConfig, type RecoveryConfig } from '../../src/recovery/config';
import type { ChildResult } from '../../src/recovery/exec';
import { RUN_EVENT, createRecoveryService, runServiceLoop, type ServiceDeps } from '../../src/recovery/service';
import { emptyState, type RecoveryState } from '../../src/recovery/state';

const OK_LINE = 'backup: ok 20261219T170000Z (hourly/20261219T170000Z.dump.age)';

let root = '';
let target = '';
let dataRoot = '';

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'recovery-svc-'));
  target = path.join(root, 'clinic-backup');
  dataRoot = path.join(root, 'data');
  fs.mkdirSync(path.join(target, 'hourly'), { recursive: true });
  fs.mkdirSync(path.join(target, 'files'), { recursive: true });
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const config = (over: Record<string, string> = {}): RecoveryConfig =>
  resolveConfig({
    env: {
      APP_ENV: 'production',
      DATABASE_URL: 'postgresql://clinic_app:a@127.0.0.1:5432/clinic_system',
      DATABASE_BYPASS_URL: 'postgresql://clinic_bypass:b@127.0.0.1:5432/clinic_system',
      DATABASE_MIGRATION_URL: 'postgresql://postgres:c@127.0.0.1:5432/clinic_system',
      DB_APP_PASSWORD: 'a',
      DB_BYPASS_PASSWORD: 'b',
      DB_STORE_PASSWORD: 'c',
      BACKUP_TARGET_DIR: target,
      BACKUP_REMOTE: '/backups',
      BACKUP_AGE_RECIPIENT: 'age1example',
      BACKUP_HEARTBEAT_FILE: path.join(dataRoot, 'Logs', 'backup-last-success'),
      STORAGE_DRIVER: 'local',
      RECOVERY_KEY_FILE: 'E:/clinic-key/clinic-age.key',
      ...over,
    },
    bundleRoot: path.join(root, 'bundle'),
    installRoot: path.join(root, 'install'),
    dataRoot,
    bashExe: 'bash',
    nodeExe: path.join(root, 'nodejs', 'node.exe'),
    pgBinDir: path.join(root, 'pg'),
    hostBinDir: path.join(root, 'bin'),
  });

type Answer = ChildResult | Promise<ChildResult>;

/** A shell that answers what the real one answers, keyed by which script was asked to run. */
const fakeSpawn = (over: { backup?: () => Answer; checkKey?: () => Answer; restore?: () => Answer; documents?: () => Answer } = {}) => {
  const calls: Array<{ file: string; args: string[] }> = [];
  const spawn = async (input: { file: string; args: string[] }): Promise<ChildResult> => {
    calls.push({ file: input.file, args: input.args });
    const script = input.args[0] ?? '';
    if (script.endsWith('backup.sh')) {
      return over.backup ? over.backup() : { code: 0, timedOut: false, stdout: `${OK_LINE}\nbackup: 4 documents encrypted to ${target}/files/\n`, stderr: '' };
    }
    if (script.endsWith('check-key.sh')) {
      return over.checkKey ? over.checkKey() : { code: 0, timedOut: false, stdout: 'check-key: OK — the key opens the newest dump\n', stderr: '' };
    }
    if (script.endsWith('restore-documents.sh')) {
      return over.documents ? over.documents() : { code: 0, timedOut: false, stdout: '', stderr: '' };
    }
    if (script.endsWith('restore.sh')) {
      return over.restore ? over.restore() : { code: 0, timedOut: false, stdout: 'restore: done in 61s\n', stderr: '' };
    }
    if (script.endsWith('rehearsal-record.sh')) {
      // What the real recorder writes for four PASS rows; `rehearsal.test.ts` runs the real one against the rows this service produces.
      return { code: 0, timedOut: false, stdout: '# Recovery rehearsal record\n\n| Objective | Target |\n\n**Result: PASSED**\n', stderr: '' };
    }
    return { code: 0, timedOut: false, stdout: '', stderr: '' };
  };
  return { spawn, calls };
};

interface Harness {
  service: ReturnType<typeof createRecoveryService>;
  calls: Array<{ file: string; args: string[] }>;
  state: () => RecoveryState;
  now: Date;
  setNow: (iso: string) => void;
  setKey: (present: boolean) => void;
  /** Another process (`clinic-recovery once`) writing the state file while this service still holds the copy it started with. */
  writeBehind: (state: RecoveryState) => void;
  log: string[];
}

const harness = (
  options: { config?: RecoveryConfig; backup?: () => Answer; checkKey?: () => Answer; restore?: () => Answer; state?: RecoveryState } = {},
): Harness => {
  const { spawn, calls } = fakeSpawn(options);
  const holder = { now: new Date('2026-12-19T17:00:00Z'), state: options.state ?? emptyState(), key: true };
  const log: string[] = [];
  const deps: ServiceDeps = {
    config: options.config ?? config(),
    spawn,
    now: () => holder.now,
    fileExists: (file) => (file === 'E:/clinic-key/clinic-age.key' ? holder.key : file === target ? fs.existsSync(file) : false),
    readState: () => ({ state: holder.state, readable: true, missing: false, error: null }),
    writeState: (_file, state) => {
      holder.state = state;
    },
    writeHeartbeat: () => true,
    log: (event) => log.push(event),
  };
  const service = createRecoveryService(deps);
  return {
    service,
    calls,
    state: () => holder.state,
    get now() {
      return holder.now;
    },
    setNow: (iso: string) => {
      holder.now = new Date(iso);
    },
    setKey: (present: boolean) => {
      holder.key = present;
    },
    writeBehind: (state: RecoveryState) => {
      holder.state = state;
    },
    log,
  };
};

const backupCalls = (calls: Array<{ args: string[] }>) => calls.filter((call) => call.args[0].endsWith('backup.sh'));

describe('the prune the schedule actually runs (#960)', () => {
  it('prunes the target on a tick, records the removal and publishes it - the call site, not the function', async () => {
    // This is the case that answers "is it wired". The retention module has its own suite; this one runs the tick that a clinic's service runs every
    // hour, against a target holding more copies than the clinic keeps, and asks what happened to the disk and to the record. A function nobody invokes
    // is the defect that has cost this track the most, so the evidence has to be the scheduled path.
    for (let index = 0; index < 30; index += 1) {
      const at = new Date(Date.UTC(2026, 11, 19, 0, 0, 0) + index * 3600_000);
      const stamp = at.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
      fs.writeFileSync(path.join(target, 'hourly', `${stamp}.dump.age`), 'x'.repeat(64));
    }
    const h = harness();
    h.setNow('2026-12-19T17:00:00.000Z');
    await h.service.tick();

    // The disk: 30 copies went in, the default policy keeps 24, so the six oldest are gone and the newest are there.
    const left = fs.readdirSync(path.join(target, 'hourly')).filter((name) => name.endsWith('.dump.age')).sort();
    expect(left).toHaveLength(24);
    expect(left[0]).toBe('20261219T060000Z.dump.age');
    // The record: the state names each removal, when it happened and why - and it is the same object the status publishes.
    const record = h.state().retention;
    expect(record).not.toBeNull();
    expect(record?.counts.hourly).toBe(24);
    expect(record?.removed).toHaveLength(6);
    expect(record?.removed.every((entry) => entry.reason === 'count')).toBe(true);
    expect(record?.removed[0].path).toBe('hourly/20261219T000000Z.dump.age');
    expect(record?.removed[0].removed_at).toBe('2026-12-19T17:00:00.000Z');
    expect(record?.kept).toHaveLength(24);
    // And it was logged, so a clinic reading its own log sees the same fact.
    expect(h.log).toContain('retention');
  });
});

describe('one tick', () => {
  it('runs the shell, records the attempt and moves the slot on', async () => {
    const h = harness();
    const result = await h.service.tick();

    expect(result.ran).toBe(true);
    expect(backupCalls(h.calls)).toHaveLength(1);
    expect(h.calls[0].args[0]).toBe(path.join(root, 'bundle', 'deploy', 'backup', 'backup.sh'));

    const state = h.state();
    expect(state.last_attempt?.outcome).toBe('success');
    expect(state.last_success?.documents).toBe(4);
    expect(state.consecutive_failures).toBe(0);
    expect(state.last_tick_at).toBe('2026-12-19T17:00:00.000Z');
    expect(state.schedule.next_due_at).toBe('2026-12-19T18:00:00.000Z');
  });

  it('passes --daily on the 02:00 slot and nothing on the others', async () => {
    const h = harness();
    h.setNow('2026-12-19T02:00:00Z');
    await h.service.tick({ daily: true });
    expect(h.calls[0].args.slice(1)).toEqual(['--daily']);

    const other = harness();
    await other.service.tick();
    expect(other.calls[0].args.slice(1)).toEqual([]);
  });

  it('counts two failures in a row, and a success clears the count', async () => {
    const failed = { code: 1, timedOut: false, stdout: '', stderr: '{"event":"backup_failed","ts":"20261219T170000Z","reason":"backup-target"}\n' };
    const h = harness({ backup: () => failed });

    await h.service.tick();
    expect(h.state().consecutive_failures).toBe(1);
    expect(h.state().last_failure?.reason).toBe('backup-target');

    h.setNow('2026-12-19T18:00:00Z');
    await h.service.tick();
    expect(h.state().consecutive_failures).toBe(2);

    const recovered = harness({ state: h.state() });
    recovered.setNow('2026-12-19T19:00:00Z');
    await recovered.service.tick();
    expect(recovered.state().consecutive_failures).toBe(0);
    // The last failure is kept: it is what the screen shows beside the newest good backup, and clearing it would hide a disk that failed an hour ago.
    expect(recovered.state().last_failure?.reason).toBe('backup-target');
  });

  // #351: the service holds the state it read when it started, and `clinic-recovery once` is a second process writing the same file. A run's increment
  // written by that second process used to be overwritten by this one's older copy - so two failures in a row read as one, and `blocked` (the state that
  // tells a clinic its backups have stopped) never arrived.
  it('adds this run\'s failure to the one already on the file, not to the copy it started with (#351)', async () => {
    const failed = { code: 1, timedOut: false, stdout: '', stderr: '{"event":"backup_failed","ts":"20261219T170000Z","reason":"backup-target"}\n' };
    const h = harness({ backup: () => failed });
    const earlier = { attempt_id: 'attempt-earlier', scope: 'database_and_documents' as const, target: 'D:/clinic-backup', started_at: '2026-12-19T16:59:00.000Z', finished_at: '2026-12-19T16:59:05.000Z', outcome: 'failed' as const, reason: 'backup-target', detail: null, documents: 0, exit_code: 1, daily: false, duration_seconds: 5 };
    // A `once` run, between this service's start and this tick: one failure on the file.
    h.writeBehind({ ...emptyState(), consecutive_failures: 1, last_attempt: earlier, last_failure: earlier });

    await h.service.tick();

    expect(h.state().consecutive_failures).toBe(2);
    // And the newest attempt is the one this tick just made, not the older one the file carried.
    expect(h.state().last_attempt?.finished_at).not.toBe(earlier.finished_at);
  });

  it('refuses to start on an installation that has no backup disk, and says which', async () => {
    const h = harness({ config: config({ BACKUP_TARGET_DIR: '' }) });
    const result = await h.service.tick();
    expect(result.ran).toBe(false);
    expect(result.reason).toBe('not-configured');
    expect(backupCalls(h.calls)).toHaveLength(0);
  });

  it('moves the slot on even when it ran nothing, so the loop cannot spin', async () => {
    // Found by reading the loop rather than by running it: a tick that returns early leaves the schedule pointing at a slot in the past, and a loop
    // that only waits when it is not due then asks again immediately, for ever. On a demo installation that is a core at 100%.
    const h = harness({ config: config({ BACKUP_TARGET_DIR: '' }) });
    await h.service.tick();
    expect(h.state().schedule.next_due_at).toBe('2026-12-19T18:00:00.000Z');
  });

  it('does not start a second run while one is going, and records that it did not', async () => {
    // A run that has not finished when the next slot arrives is the one case where doing nothing is right: two `pg_dump`s at once is a slower
    // backup and a target written by two runs.
    let release: (value: ChildResult) => void = () => undefined;
    const h = harness({ backup: () => new Promise<ChildResult>((resolve) => { release = resolve; }) });
    const first = h.service.tick();
    // One turn of the event loop is enough for the first tick to reach its spawn.
    await new Promise((resolve) => setImmediate(resolve));
    const second = await h.service.tick();
    expect(second.ran).toBe(false);
    expect(second.reason).toBe('overlap');
    release({ code: 0, timedOut: false, stdout: OK_LINE, stderr: '' });
    await first;
    expect(backupCalls(h.calls)).toHaveLength(1);
    expect(h.state().last_skip?.reason).toBe('overlap');
  });
});

describe('a service stop while a run is going', () => {
  it('terminates the child, records the interruption, and does not fail the machine', async () => {
    const events: string[] = [];
    // The reviewer's finding: the docblock promised this and nothing held the child. WinSW's 30-second stoptimeout would hard-kill node and leave
    // `pg_dump` and `rclone` orphaned mid-backup, which is a half-written backup on the clinic's disk at the worst moment.
    let killed = 0;
    let heartbeats = 0;
    const state = emptyState();
    state.last_success = {
      attempt_id: 'attempt-previous',
      scope: 'database_and_documents',
      target: 'D:/clinic-backup',
      started_at: '2026-12-19T16:00:00.000Z',
      finished_at: '2026-12-19T16:04:00.000Z',
      outcome: 'success',
      reason: null,
      detail: null,
      documents: 2,
      exit_code: 0,
      daily: false,
      duration_seconds: 240,
    };
    state.last_attempt = state.last_success;
    const service = createRecoveryService({
      config: config(),
      spawn: (_input, hooks) =>
        new Promise<ChildResult>((resolve) => {
          if (hooks && hooks.onSpawn) {
            hooks.onSpawn({
              kill: () => {
                killed += 1;
                resolve({ code: null, timedOut: false, stdout: 'backup: starting\n', stderr: '' });
              },
            });
          }
        }),
      now: () => new Date('2026-12-19T17:00:00Z'),
      fileExists: () => true,
      readState: () => ({ state, readable: true, missing: false, error: null }),
      writeState: (_file, next) => {
        Object.assign(state, next);
      },
      writeHeartbeat: () => {
        heartbeats += 1;
        return true;
      },
      log: (event) => events.push(event),
    });

    const ticking = service.tick();
    await new Promise((resolve) => setImmediate(resolve));
    service.stop();
    const result = await ticking;

    expect(killed).toBe(1);
    expect(result.attempt?.outcome).toBe('stopped-by-service');
    // Nothing said the backup was wrong, so the heartbeat is not rewritten with a failure and the failure count does not move: two ordinary restarts
    // must not read as a broken clinic.
    expect(heartbeats).toBe(0);
    expect(state.consecutive_failures).toBe(0);
    expect(state.last_failure).toBeNull();
    expect(state.last_attempt?.outcome).toBe('stopped-by-service');
    // The slot still moves on, so the loop does not ask again the moment the run is gone.
    expect(state.schedule.next_due_at).toBe('2026-12-19T18:00:00.000Z');
    // And the log says one thing, not two: the stop is an interruption, and it is not also a failure. It used to be both, because the run's own line was
    // a ternary with no third arm.
    expect(events.filter((event) => event === 'backup_interrupted')).toHaveLength(1);
    expect(events).not.toContain('backup_failed');
  });

  it("writes the run's own line from the outcome, so a timed-out run is a failure and not an interruption", async () => {
    const h = harness({ backup: () => ({ code: null, timedOut: true, stdout: 'backup: starting\n', stderr: '' }) });
    const result = await h.service.tick();

    expect(result.attempt?.outcome).toBe('timed-out');
    expect(h.log.filter((event) => event === 'backup_failed')).toHaveLength(1);
    expect(h.log).not.toContain('backup_interrupted');
    expect(h.log).not.toContain('backup_finished');
  });

  it('has a line for every outcome a run can have', () => {
    // Exhaustive by type: `RUN_EVENT` is a `Record<AttemptOutcome, string>`, so a fifth outcome cannot be added without a decision here. Asserted as a
    // whole object so the labels themselves are the claim, rather than "some line was written".
    expect(RUN_EVENT).toEqual({
      success: 'backup_finished',
      failed: 'backup_failed',
      'timed-out': 'backup_failed',
      'stopped-by-service': 'backup_interrupted',
    });
  });
});

describe('the key media', () => {
  it('is checked after a run when it is in the machine, and the date is kept', async () => {
    const h = harness();
    await h.service.tick();
    const checkCall = h.calls.find((call) => call.args[0].endsWith('check-key.sh'));
    expect(checkCall).toBeDefined();
    expect(checkCall?.args.slice(1)).toEqual(['E:/clinic-key/clinic-age.key', target]);
    expect(h.state().key_check?.outcome).toBe('ok');
    expect(h.state().key_check?.checked_at).toBe('2026-12-19T17:00:00.000Z');
  });

  it('records an absent stick as absent, not as a failure and not as a pass', async () => {
    const h = harness();
    h.setKey(false);
    await h.service.tick();
    expect(h.calls.some((call) => call.args[0].endsWith('check-key.sh'))).toBe(false);
    expect(h.state().key_check?.outcome).toBe('absent');
    // Nothing has ever been proven on this machine, so there is no date to show: null, not the time of a check that did not happen.
    expect(h.state().key_check?.last_ok_at).toBeNull();
  });

  it('keeps the date of the last OK when the stick is put away again', async () => {
    const h = harness();
    await h.service.tick();
    const firstOk = h.state().key_check?.checked_at;
    expect(firstOk).toBe('2026-12-19T17:00:00.000Z');
    h.setKey(false);
    h.setNow('2026-12-19T18:00:00.000Z');
    await h.service.tick();
    expect(h.state().key_check?.outcome).toBe('absent');
    expect(h.state().key_check?.last_ok_at).toBe(firstOk);
  });

  it('records a wrong key as a failure that names it', async () => {
    const h = harness({
      checkKey: () => ({ code: 1, timedOut: false, stdout: '', stderr: 'check-key.sh: key-wrong: /e/clinic-key/clinic-age.key does not open 20261219T170000Z.dump.age\n' }),
    });
    await h.service.tick();
    expect(h.state().key_check?.outcome).toBe('failed');
    expect(h.state().key_check?.reason).toBe('key-wrong');
  });
});

describe('the rehearsal', () => {
  const aDump = () => fs.writeFileSync(path.join(target, 'hourly', '20261219T020000Z.dump.age'), 'ciphertext');

  it('does not run when the key is not in the machine, and says it was not run', async () => {
    const h = harness();
    h.setKey(false);
    h.setNow('2026-12-19T02:00:00Z');
    await h.service.tick({ daily: true });
    expect(h.calls.some((call) => call.args[0].endsWith('restore.sh'))).toBe(false);
    expect(h.state().rehearsal?.outcome).toBe('skipped');
    expect(h.state().rehearsal?.reason).toBe('key-absent');
  });

  it('runs on the daily slot when a month has passed, and not before', async () => {
    aDump();
    const state = emptyState();
    state.rehearsal = {
      started_at: '2026-12-01T02:00:00.000Z',
      finished_at: '2026-12-01T02:02:00.000Z',
      outcome: 'passed',
      reason: null,
      restore_seconds: 61,
      rpo_seconds: 3600,
      record_path: path.join(dataRoot, 'Recovery', 'rehearsals', '2026-12-01.md'),
    };
    const recent = harness({ state });
    recent.setNow('2026-12-19T02:00:00Z');
    await recent.service.tick({ daily: true });
    expect(recent.calls.some((call) => call.args[0].endsWith('restore.sh'))).toBe(false);
    expect(recent.state().rehearsal?.outcome).toBe('passed');

    const due = harness({ state });
    due.setNow('2027-01-05T02:00:00Z');
    await due.service.tick({ daily: true });
    expect(due.calls.some((call) => call.args[0].endsWith('restore.sh'))).toBe(true);
    expect(due.state().rehearsal?.outcome).toBe('passed');
    // The record is written, because a rehearsal whose result is only in a JSON file is not evidence a person can keep.
    expect(fs.existsSync(due.state().rehearsal?.record_path ?? '')).toBe(true);
    expect(fs.readFileSync(due.state().rehearsal?.record_path ?? '', 'utf8')).toContain('Result: PASSED');
    // The decrypted documents do not stay on the machine.
    expect(fs.readdirSync(path.join(dataRoot, 'Recovery')).filter((name) => name.startsWith('rehearsal-'))).toEqual([]);
  });

  it('records a failed restore as a failed rehearsal rather than as a skip', async () => {
    aDump();
    const h = harness({ restore: () => ({ code: 1, timedOut: false, stdout: '', stderr: 'restore.sh: verify-restore: FAILED\n' }) });
    h.setNow('2026-12-19T02:00:00Z');
    await h.service.tick({ daily: true });
    expect(h.state().rehearsal?.outcome).toBe('failed');
    expect(h.state().rehearsal?.reason).toBe('verify-restore');
  });

  it('never rehearses on a slot that is not the daily one', async () => {
    // A rehearsal restores the whole database. Doing it every hour would be a second clinic running on the clinic's own machine.
    aDump();
    const h = harness();
    h.setNow('2026-12-19T17:00:00Z');
    await h.service.tick({ daily: false });
    expect(h.calls.some((call) => call.args[0].endsWith('restore.sh'))).toBe(false);
    expect(h.state().rehearsal).toBeNull();
  });
});

describe('the loop', () => {
  it('runs the slot that was missed once, and then waits for the next one', async () => {
    const state = emptyState();
    state.schedule.next_due_at = '2026-12-19T14:00:00.000Z';
    const now = new Date('2026-12-19T17:00:00Z');
    let ticks = 0;
    const stop = { value: false };
    await runServiceLoop({
      config: config(),
      spawn: async () => {
        ticks += 1;
        return { code: 0, timedOut: false, stdout: OK_LINE, stderr: '' };
      },
      now: () => now,
      sleep: async () => {
        stop.value = true;
      },
      isStopping: () => stop.value,
      fileExists: () => false,
      readState: () => ({ state, readable: true, missing: false, error: null }),
      writeState: (_file, next) => {
        Object.assign(state, next);
      },
      writeHeartbeat: () => true,
      log: () => undefined,
    });
    expect(ticks).toBe(1);
    expect(state.schedule.next_due_at).toBe('2026-12-19T18:00:00.000Z');
    expect(state.service_started_at).toBe('2026-12-19T17:00:00.000Z');
  });

  it('keeps going when a tick throws, and schedules the next slot', async () => {
    const state = emptyState();
    let attempts = 0;
    const stop = { value: false };
    await runServiceLoop({
      config: config(),
      spawn: async () => {
        attempts += 1;
        throw new Error('spawn ENOENT');
      },
      now: () => new Date('2026-12-19T17:00:00Z'),
      sleep: async () => {
        stop.value = true;
      },
      isStopping: () => stop.value,
      fileExists: () => false,
      readState: () => ({ state, readable: true, missing: false, error: null }),
      writeState: (_file, next) => {
        Object.assign(state, next);
      },
      writeHeartbeat: () => true,
      log: () => undefined,
    });
    expect(attempts).toBe(1);
    expect(state.schedule.next_due_at).toBe('2026-12-19T18:00:00.000Z');
  });
});
