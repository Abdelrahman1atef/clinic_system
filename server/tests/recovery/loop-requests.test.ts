/**
 * The loop, with a request in it.
 *
 * Two things are being proved here that a unit test of `apply.ts` cannot: that a request published while the service is running is picked up between
 * runs rather than at the next hourly slot, and that a run in flight keeps the configuration it started with even when the settings change underneath it.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

import { resolveConfig, toBashPath, type RecoveryConfig } from '../../src/recovery/config';
import type { ChildResult } from '../../src/recovery/exec';
import { createRecoveryService, runServiceLoop, type LoopDeps, type RecoveryService } from '../../src/recovery/service';
import { newRequestId, publishRequest, readResult, type RecoveryRequest } from '../../src/recovery/requests';
import { readSettings, settingsPath } from '../../src/recovery/settings';
import { emptyState, type RecoveryState } from '../../src/recovery/state';
import { productStatusPath, readProductStatus } from '../../src/recovery/statusfile';

const OK_LINE = 'backup: ok 20261223T100000Z (hourly/20261223T100000Z.dump.age)';

let root = '';
let target = '';
let dataRoot = '';
let settingsFile = '';

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'recovery-loop-'));
  target = path.join(root, 'clinic-backup');
  dataRoot = path.join(root, 'data');
  fs.mkdirSync(path.join(target, 'hourly'), { recursive: true });
  fs.mkdirSync(dataRoot, { recursive: true });
  settingsFile = settingsPath(path.join(dataRoot, 'Recovery'));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const config = (over: Record<string, string> = {}): RecoveryConfig =>
  resolveConfig({
    env: {
      DATABASE_BYPASS_URL: 'postgresql://clinic_bypass:b@127.0.0.1:5432/clinic_system',
      DATABASE_MIGRATION_URL: 'postgresql://postgres:c@127.0.0.1:5432/clinic_system',
      DB_APP_PASSWORD: 'a',
      DB_BYPASS_PASSWORD: 'b',
      DB_STORE_PASSWORD: 'c',
      BACKUP_TARGET_DIR: target,
      BACKUP_REMOTE: '/backups',
      BACKUP_AGE_RECIPIENT: 'age1example',
      STORAGE_DRIVER: 'local',
      RECOVERY_KEY_FILE: 'E:/clinic-key/clinic-age.key',
      ...over,
    },
    bundleRoot: path.join(root, 'bundle'),
    installRoot: path.join(root, 'install'),
    dataRoot,
    bashExe: 'bash',
    nodeExe: 'node',
    pgBinDir: path.join(root, 'pg'),
    hostBinDir: path.join(root, 'bin'),
  });

const destinationRequest = (value: string): RecoveryRequest => ({
  version: 1,
  request_id: newRequestId(),
  operation: 'set_destination',
  value,
  requested_at: '2026-12-23T09:59:00.000Z',
  requested_by: 'Dr. Sami',
});

const backupRequest = (): RecoveryRequest => ({
  version: 1,
  request_id: newRequestId(),
  operation: 'backup_now',
  value: null,
  requested_at: '2026-12-23T09:59:00.000Z',
  requested_by: 'Dr. Sami',
});

interface Harness {
  deps: LoopDeps;
  state: () => RecoveryState;
  calls: Array<{ file: string; args: string[]; env?: NodeJS.ProcessEnv }>;
  stop: () => void;
}

/**
 * A loop that runs a fixed number of iterations. `sleep` is the only place the loop yields without running a backup, so counting there is how the test
 * ends it rather than waiting for a real minute.
 */
const harness = (options: { guard?: ChildResult; backup?: () => Promise<ChildResult>; iterations?: number } = {}): Harness => {
  // Typed explicitly: an object literal would narrow `next_due_at` to `string`, and the state the loop reads back has `string | null` there.
  const holder: { now: Date; state: RecoveryState; stop: boolean; sleeps: number } = {
    now: new Date('2026-12-23T09:59:30Z'),
    state: { ...emptyState(), schedule: { next_due_at: '2026-12-23T12:00:00.000Z' } },
    stop: false,
    sleeps: 0,
  };
  const calls: Harness['calls'] = [];
  const limit = options.iterations ?? 3;
  const deps: LoopDeps = {
    config: config(),
    spawn: async (input) => {
      calls.push({ file: input.file, args: input.args, env: input.env });
      const script = input.args[0] ?? '';
      if (script.endsWith('target-guard.sh')) return options.guard ?? { code: 0, timedOut: false, stdout: 'target-guard: ok\n', stderr: '' };
      if (script.endsWith('backup.sh')) {
        if (options.backup) return options.backup();
        return { code: 0, timedOut: false, stdout: `${OK_LINE}\nbackup: 2 documents encrypted to ${target}/files/\n{"event":"backup_scope","scope":"database_and_documents"}\n`, stderr: '' };
      }
      if (script.endsWith('check-key.sh')) return { code: 0, timedOut: false, stdout: 'check-key: OK\n', stderr: '' };
      return { code: 0, timedOut: false, stdout: '', stderr: '' };
    },
    now: () => holder.now,
    fileExists: () => true,
    readState: () => ({ state: holder.state, readable: true, missing: false, error: null }),
    writeState: (_file, state) => {
      holder.state = state;
    },
    writeHeartbeat: () => true,
    log: () => undefined,
    sleep: async () => {
      holder.sleeps += 1;
      if (holder.sleeps >= limit) holder.stop = true;
    },
    isStopping: () => holder.stop,
    // The account the process is running as, as the service asks itself once at startup. Recorded in the state and published for the proof to compare.
    readAccount: () => 'nt service\\clinic-recovery',
  };
  return { deps, state: () => holder.state, calls, stop: () => (holder.stop = true) };
};

describe('a request made while the service is running', () => {
  it('is applied between runs, without waiting for the next slot and without a restart', async () => {
    const harnessed = harness({ iterations: 2 });
    publishRequest(harnessed.deps.config.recoveryDir, destinationRequest('E:/other-disk'));
    await runServiceLoop(harnessed.deps);

    // The guard was asked before anything was written, and the document now carries the new destination.
    expect(harnessed.calls.some((call) => call.args[0]?.endsWith('target-guard.sh'))).toBe(true);
    expect(readSettings(settingsFile).settings?.target).toBe('E:/other-disk');
    expect(harnessed.state().settings.path).toBe('E:/other-disk');
    expect(harnessed.state().settings.source).toBe('config.json');
    // No backup ran: a destination change is not a run.
    expect(harnessed.calls.filter((call) => call.args[0]?.endsWith('backup.sh'))).toHaveLength(0);
  });

  it('answers a refused destination with a reason and a next step, and keeps the old one', async () => {
    const harnessed = harness({ iterations: 2, guard: { code: 2, timedOut: false, stdout: '', stderr: '{"reason":"the target directory does not exist"}\n' } });
    const request = destinationRequest('D:/gone');
    publishRequest(harnessed.deps.config.recoveryDir, request);
    await runServiceLoop(harnessed.deps);

    const answered = readResult(harnessed.deps.config.recoveryDir, request.request_id);
    expect(answered?.state).toBe('refused');
    expect(answered?.reason).toBe('target-missing');
    expect(answered?.next_step).toBeTruthy();
    // The seeded document still says the installation's own destination.
    expect(readSettings(settingsFile).settings?.target).toBe(target);
  });
});

describe('a backup asked for from the product', () => {
  it('runs between slots and answers with the attempt id of the run it produced', async () => {
    const harnessed = harness({ iterations: 2 });
    const request = backupRequest();
    publishRequest(harnessed.deps.config.recoveryDir, request);
    await runServiceLoop(harnessed.deps);

    const backupCall = harnessed.calls.find((call) => call.args[0]?.endsWith('backup.sh'));
    expect(backupCall).toBeDefined();
    // The identity travels in the environment, so the shell can write it into the row and the manifest without a quoting rule in between.
    expect(backupCall?.env?.RECOVERY_ATTEMPT_ID).toBe(harnessed.state().last_attempt?.attempt_id);

    const answered = readResult(harnessed.deps.config.recoveryDir, request.request_id);
    expect(answered?.state).toBe('applied');
    expect(answered?.attempt_id).toBe(harnessed.state().last_attempt?.attempt_id);
    // The scope is the run's own record, taken from the line the shell wrote - not counted from the documents it happened to mirror.
    expect(harnessed.state().last_attempt?.scope).toBe('database_and_documents');
  });

  it('records an unknown scope as unknown when the shell says nothing about coverage', async () => {
    const harnessed = harness({ iterations: 2, backup: async () => ({ code: 0, timedOut: false, stdout: `${OK_LINE}\n`, stderr: '' }) });
    publishRequest(harnessed.deps.config.recoveryDir, backupRequest());
    await runServiceLoop(harnessed.deps);
    expect(harnessed.state().last_attempt?.scope).toBe('unknown');
  });
});

describe('what the product reads', () => {
  it('publishes the account it is running as, the verdict and the last run, in one document', async () => {
    const harnessed = harness({ iterations: 2 });
    publishRequest(harnessed.deps.config.recoveryDir, backupRequest());
    await runServiceLoop(harnessed.deps);

    const published = readProductStatus(productStatusPath(harnessed.deps.config.recoveryDir));
    expect(published.readable).toBe(true);
    // The account is the process's own answer, not the one the service definition named.
    expect(published.status?.service.account).toBe('nt service\\clinic-recovery');
    expect(published.status?.verdict).toBeDefined();
    expect(published.status?.settings.path).toBe(target);
    expect(published.status?.last_success?.scope).toBe('database_and_documents');
    expect(published.status?.last_success?.target).toBe(target);
    expect(published.status?.last_success?.attempt_id).toBeTruthy();
    expect(published.status?.requests.last?.state).toBe('applied');
  });
});

describe('a run in flight', () => {
  it('keeps the destination it started with, even when the settings change while it is going', async () => {
    let release: (() => void) | null = null;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const harnessed = harness({
      backup: async () => {
        await blocked;
        return { code: 0, timedOut: false, stdout: `${OK_LINE}\n{"event":"backup_scope","scope":"database_and_documents"}\n`, stderr: '' };
      },
    });

    const service: RecoveryService = createRecoveryService(harnessed.deps);
    const running = service.tick({ daily: false });
    // The configuration changes underneath the run, which is exactly what the loop does between runs.
    service.reconfigure({ ...harnessed.deps.config, targetWindowsPath: 'E:/other-disk', targetBashPath: '/e/other-disk' }, {
      path: 'E:/other-disk',
      source: 'config.json',
      updated_at: '2026-12-23T09:59:59.000Z',
      error: null,
      same_device: false,
    });
    release!();
    const outcome = await running;

    const backupCall = harnessed.calls.find((call) => call.args[0]?.endsWith('backup.sh'));
    expect(backupCall?.env?.BACKUP_REMOTE).toBe(toBashPath(target));
    expect(outcome.attempt?.outcome).toBe('success');
    // The destination the run used is the one recorded with it, and the state's applied settings are the new one: they are two different facts.
    expect(harnessed.state().settings.path).toBe('E:/other-disk');
  });
});
