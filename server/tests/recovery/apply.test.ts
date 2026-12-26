/**
 * Applying a request: the guard decides, the service writes, and a refusal leaves the previous destination in force.
 *
 * The guard is faked here on purpose - `target-guard.sh` has its own tests in `tests/deploy/` - and what is asserted is the part that lives in the
 * service: that the guard runs before anything is written, that its answer is carried into the reply in words an operator can act on, and that a
 * refused destination changes nothing.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

import { answerBackupNow, applyDestinationRequest, guardDestination, type ApplyDeps } from '../../src/recovery/apply';
import { resolveConfig, toBashPath, type RecoveryConfig } from '../../src/recovery/config';
import type { ChildResult } from '../../src/recovery/exec';
import { readSettings, settingsPath } from '../../src/recovery/settings';
import type { RecoveryRequest } from '../../src/recovery/requests';

let root = '';
let dataRoot = '';

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'recovery-apply-'));
  dataRoot = path.join(root, 'data');
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const config = (): RecoveryConfig =>
  resolveConfig({
    env: { BACKUP_TARGET_DIR: 'D:/clinic-backup', BACKUP_AGE_RECIPIENT: 'age1example', STORAGE_DRIVER: 'local' },
    bundleRoot: path.join(root, 'bundle'),
    installRoot: path.join(root, 'install'),
    dataRoot,
    bashExe: 'bash',
    nodeExe: 'node',
    pgBinDir: path.join(root, 'pg'),
    hostBinDir: path.join(root, 'bin'),
  });

const deps = (answer: ChildResult, over: Partial<RecoveryConfig> = {}): ApplyDeps & { calls: Array<{ file: string; args: string[]; env: Record<string, string | undefined> | undefined }> } => {
  const calls: Array<{ file: string; args: string[]; env: Record<string, string | undefined> | undefined }> = [];
  return {
    config: { ...config(), ...over },
    settingsFile: settingsPath(path.join(dataRoot, 'Recovery')),
    spawn: async (input) => {
      calls.push({ file: input.file, args: input.args, env: input.env });
      return answer;
    },
    now: () => new Date('2026-12-23T10:00:00Z'),
    log: () => undefined,
    calls,
  };
};

const request = (value: string, over: Partial<RecoveryRequest> = {}): RecoveryRequest => ({
  version: 1,
  request_id: '11111111-2222-3333-4444-555555555555',
  operation: 'set_destination',
  value,
  requested_at: '2026-12-23T09:59:00.000Z',
  requested_by: 'Dr. Sami',
  ...over,
});

const ok: ChildResult = { code: 0, timedOut: false, stdout: 'target-guard: /e/clinic-backup on device 2, data (/d/data) on 1\n', stderr: '' };

describe('the guard', () => {
  it('is asked with the destination and the data directory, in the form the shell understands', async () => {
    const harness = deps(ok);
    const verdict = await guardDestination(harness, 'E:\\clinic-backup');
    expect(verdict.ok).toBe(true);
    expect(harness.calls).toHaveLength(1);
    expect(harness.calls[0].args[0]).toBe(harness.config.targetGuardScript);
    expect(harness.calls[0].args[1]).toBe('/e/clinic-backup');
    expect(harness.calls[0].args[2]).toBe(toBashPath(harness.config.uploadsDir));
  });

  it('turns "the folder is not there" into a reason and a next step', async () => {
    const harness = deps({ code: 2, timedOut: false, stdout: '', stderr: '{"event":"backup_target_missing","reason":"the target directory does not exist"}\n' });
    const verdict = await guardDestination(harness, 'D:/gone');
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toBe('target-missing');
    expect(verdict.detail).toContain('does not exist');
    expect(verdict.nextStep).toContain('Attach the backup disk');
  });

  it('turns "same disk as the data" into its own reason, not a generic failure', async () => {
    const harness = deps({ code: 3, timedOut: false, stdout: '', stderr: '{"event":"backup_target_same_device","reason":"the target is on the same device as the data it exists to survive"}\n' });
    const verdict = await guardDestination(harness, 'D:/clinic-backup');
    expect(verdict.reason).toBe('target-same-device');
    expect(verdict.nextStep).toContain('other than the one the clinic');
  });

  it('refuses a relative path without asking the shell, because the shell would resolve it against a directory nobody chose', async () => {
    const harness = deps(ok);
    const verdict = await guardDestination(harness, 'clinic-backup');
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toBe('target-not-absolute');
    expect(harness.calls).toHaveLength(0);
  });
});

describe('the acknowledged same-disk destination', () => {
  const accepted: ChildResult = {
    code: 0,
    timedOut: false,
    stdout: 'target-guard: /c/programdata/kelancare/backups on device 1, data (/c/programdata/kelancare/uploads) on 1\n',
    stderr:
      '{"event":"backup_target_same_device_accepted","target":"/c/programdata/kelancare/backups","data":"/c/programdata/kelancare/uploads","device":"1","reason":"the target is on the same device as the clinic\'s data, and this installation recorded at setup that its operator accepted a copy that survives a mistake and not the disk failing"}\n',
  };

  it('does not send A\'s consent to the guard when the operator proposes B', async () => {
    const target = 'D:/clinic-backup';
    const harness = deps(accepted, {
      env: { ...config().env, BACKUP_TARGET_SAME_DEVICE: '1', BACKUP_TARGET_SAME_DEVICE_PATH: target },
    });
    await guardDestination(harness, target);
    await guardDestination(harness, 'D:/different-folder');
    expect(harness.calls[0].env).toMatchObject({ BACKUP_TARGET_SAME_DEVICE: '1', BACKUP_TARGET_SAME_DEVICE_PATH: '/d/clinic-backup' });
    expect(harness.calls[1].env).toMatchObject({ BACKUP_TARGET_SAME_DEVICE: '0', BACKUP_TARGET_SAME_DEVICE_PATH: '' });
  });

  it('is accepted, and the verdict says why rather than calling it a second disk', async () => {
    const harness = deps(accepted);
    const verdict = await guardDestination(harness, 'C:/ProgramData/Kelancare/Backups');
    expect(verdict.ok).toBe(true);
    expect(verdict.sameDevice).toBe(true);
    expect(verdict.detail).toContain('same disk');
  });

  it('records the acknowledgement on the document, so the screen can say what such a copy survives', async () => {
    const harness = deps(accepted);
    const applied = await applyDestinationRequest(harness, request('C:/ProgramData/Kelancare/Backups'));
    expect(applied.result.state).toBe('applied');
    expect(readSettings(harness.settingsFile).settings?.same_device).toBe(true);
  });

  it('is a second disk when the guard says nothing about a device, and the warning is not carried over', async () => {
    const harness = deps(ok);
    const applied = await applyDestinationRequest(harness, request('E:/clinic-backup'));
    expect(applied.result.state).toBe('applied');
    expect(readSettings(harness.settingsFile).settings?.same_device).toBe(false);
  });
});

describe('applying a destination', () => {
  it('writes the document only after the guard accepts it, and records who asked', async () => {
    const harness = deps(ok);
    const applied = await applyDestinationRequest(harness, request('E:/clinic-backup'));
    expect(applied.result.state).toBe('applied');
    expect(applied.result.target).toBe('E:/clinic-backup');
    expect(applied.config.targetWindowsPath).toBe('E:/clinic-backup');
    const written = readSettings(harness.settingsFile);
    expect(written.settings).toMatchObject({ target: 'E:/clinic-backup', seeded_from: 'request', updated_by: 'Dr. Sami' });
  });

  it('leaves the previous destination in force when the guard refuses, and says what to do next', async () => {
    const harness = deps({ code: 2, timedOut: false, stdout: '', stderr: '{"reason":"the target directory does not exist"}\n' });
    const applied = await applyDestinationRequest(harness, request('D:/gone'));
    expect(applied.result.state).toBe('refused');
    expect(applied.result.reason).toBe('target-missing');
    expect(applied.result.next_step).toBeTruthy();
    expect(applied.result.target).toBe('D:/clinic-backup');
    expect(applied.config.targetWindowsPath).toBe('D:/clinic-backup');
    // Nothing was written: a refused request is not a settings change.
    expect(fs.existsSync(harness.settingsFile)).toBe(false);
  });
});

describe('answering a backup request', () => {
  it('names the run it produced, with the attempt id rather than the request id', () => {
    const answered = answerBackupNow(request('', { operation: 'backup_now', value: null }), { attempt_id: 'attempt-9', outcome: 'success', reason: null }, new Date('2026-12-23T10:00:00Z'), 'D:/clinic-backup');
    expect(answered.state).toBe('applied');
    expect(answered.attempt_id).toBe('attempt-9');
    expect(answered.request_id).toBe('11111111-2222-3333-4444-555555555555');
  });

  it('refuses rather than pretending when no run happened, and says what to do about it', () => {
    const answered = answerBackupNow(request('', { operation: 'backup_now', value: null }), null, new Date('2026-12-23T10:00:00Z'), 'D:/clinic-backup');
    expect(answered.state).toBe('refused');
    expect(answered.reason).toBe('not-run');
    expect(answered.next_step).toBeTruthy();
    expect(answered.attempt_id).toBeNull();
  });
});
