/**
 * 079 (WP-06): the one answer an operator gets from a clinic machine, and the exit code that makes it usable from a script.
 *
 * `status` is the whole point of the service being a service: an operator (or the installer, or the Windows CI job) asks one question and gets an
 * answer that is true, including when the answer is that nothing has been running. The exit code is part of the contract, because "the machine says
 * it is healthy" has to be something a check can fail on.
 */

import path from 'path';

import { resolveConfig, type RecoveryConfig } from '../../src/recovery/config';
import { buildStatus, exitCodeFor, formatStatus } from '../../src/recovery/status';
import { emptyState, type Attempt, type RecoveryState } from '../../src/recovery/state';

const DATA = 'C:\\ProgramData\\Kelancare';

const config = (over: Record<string, string> = {}): RecoveryConfig =>
  resolveConfig({
    env: {
      BACKUP_TARGET_DIR: 'D:/clinic-backup',
      BACKUP_HEARTBEAT_FILE: path.join(DATA, 'Logs', 'backup-last-success'),
      RECOVERY_KEY_FILE: 'E:/clinic-key/clinic-age.key',
      ...over,
    },
    bundleRoot: 'C:\\Program Files\\Kelancare\\Versions\\1.0.0',
    installRoot: 'C:\\Program Files\\Kelancare',
    dataRoot: DATA,
    bashExe: 'C:\\Program Files\\bash.exe',
    nodeExe: 'C:\\Program Files\\nodejs\\node.exe',
    pgBinDir: 'C:\\Program Files\\Kelancare\\Host\\pgsql\\bin',
    hostBinDir: 'C:\\Program Files\\Kelancare\\Host\\bin',
  });

const attempt = (over: Partial<Attempt> = {}): Attempt => ({
  attempt_id: 'attempt-1',
  scope: 'database_and_documents',
  target: 'D:/clinic-backup',
  started_at: '2026-12-19T17:00:00.000Z',
  finished_at: '2026-12-19T17:04:00.000Z',
  outcome: 'success',
  reason: null,
  detail: null,
  documents: 3,
  exit_code: 0,
  daily: false,
  duration_seconds: 240,
  ...over,
});

const report = (state: RecoveryState | null, options: { now?: string; targetPresent?: boolean; readable?: boolean } = {}) =>
  buildStatus({
    config: config(),
    now: new Date(options.now ?? '2026-12-19T17:10:00Z'),
    // A state that is not there is `missing`; one that is there and unreadable is not. The two are different answers and the test says which it means.
    read: { state, readable: options.readable ?? state !== null, missing: options.readable === false ? false : state === null, error: state === null ? 'missing' : null },
    fileExists: () => options.targetPresent ?? true,
    settingsFile: path.join(DATA, 'Recovery', 'config.json'),
  });

describe('the answer an operator gets', () => {
  it('is ok, with the age of the last success and the date the key was last proven', () => {
    const state = emptyState();
    state.last_tick_at = '2026-12-19T17:04:00.000Z';
    state.last_attempt = attempt();
    state.last_success = attempt();
    state.key_check = { checked_at: '2026-12-19T17:05:00.000Z', outcome: 'ok', reason: null, detail: null, key_path: 'E:/clinic-key/clinic-age.key', last_ok_at: '2026-12-19T17:05:00.000Z' };

    const status = report(state);
    expect(status.verdict).toBe('ok');
    expect(status.exit_code).toBe(0);
    expect(status.last_success_age_seconds).toBe(360);
    expect(status.key.last_ok_at).toBe('2026-12-19T17:05:00.000Z');

    const text = formatStatus(status);
    expect(text).toContain('ok');
    expect(text).toContain('D:/clinic-backup');
    expect(text).toContain('2026-12-19T17:05:00.000Z');
  });

  it('is failing with the reason, and a non-zero exit, as soon as a run fails', () => {
    const state = emptyState();
    state.last_tick_at = '2026-12-19T17:04:00.000Z';
    state.last_success = attempt({ finished_at: '2026-12-19T16:00:00.000Z' });
    state.last_failure = attempt({ outcome: 'failed', reason: 'backup-target', detail: 'the target directory does not exist', finished_at: '2026-12-19T17:04:00.000Z' });
    state.last_attempt = state.last_failure;
    state.consecutive_failures = 1;

    const status = report(state);
    expect(status.verdict).toBe('failing');
    expect(status.exit_code).toBe(1);
    expect(formatStatus(status)).toContain('backup-target');
    expect(formatStatus(status)).toContain('the target directory does not exist');
  });

  it('names the disk when the disk is the thing that is missing', () => {
    const state = emptyState();
    state.last_tick_at = '2026-12-19T17:04:00.000Z';
    state.last_failure = attempt({ outcome: 'failed', reason: 'backup-target', finished_at: '2026-12-19T17:04:00.000Z' });
    state.last_attempt = state.last_failure;
    state.consecutive_failures = 2;

    const status = report(state, { targetPresent: false });
    expect(status.verdict).toBe('blocked');
    expect(status.target.present).toBe(false);
    const text = formatStatus(status);
    expect(text).toContain('D:/clinic-backup');
    expect(text).toMatch(/not there|absent|missing/i);
  });

  it('says the service is not running when nothing has ticked, rather than reporting the last good run', () => {
    const state = emptyState();
    state.last_tick_at = '2026-12-19T17:04:00.000Z';
    state.last_attempt = attempt();
    state.last_success = attempt();

    const status = report(state, { now: '2026-12-20T09:00:00Z' });
    expect(status.verdict).toBe('stalled');
    expect(status.exit_code).toBe(1);
    expect(formatStatus(status)).toMatch(/not running|stalled/i);
  });

  it('is never-run on a machine where the service has never written its state', () => {
    const status = report(null);
    expect(status.verdict).toBe('never-run');
    expect(status.exit_code).toBe(1);
    expect(formatStatus(status)).toMatch(/never/i);
  });

  it('is unreadable when the state file cannot be read, which is not a healthy machine', () => {
    const status = report(emptyState(), { readable: false });
    expect(status.verdict).toBe('unreadable');
    expect(status.exit_code).toBe(1);
  });

  it('is not-configured on a demo installation, and says why rather than pretending', () => {
    const status = buildStatus({
      config: config({ BACKUP_TARGET_DIR: '' }),
      now: new Date('2026-12-19T17:10:00Z'),
      read: { state: emptyState(), readable: true, missing: false, error: null },
      fileExists: () => false,
      settingsFile: path.join(DATA, 'Recovery', 'config.json'),
    });
    expect(status.verdict).toBe('not-configured');
    expect(status.exit_code).toBe(1);
    expect(formatStatus(status)).toMatch(/no backup disk|demo/i);
  });

  it('says when the key proof is older than the promised quarter, and does not count a missing date as due (#212)', () => {
    const proven = (lastOk: string | null) => {
      const state = emptyState();
      state.last_tick_at = '2026-12-19T17:04:00.000Z';
      state.last_attempt = attempt();
      state.last_success = attempt();
      state.key_check = { checked_at: '2026-12-19T17:05:00.000Z', outcome: lastOk ? 'ok' : 'absent', reason: null, detail: null,
        key_path: 'E:/clinic-key/clinic-age.key', last_ok_at: lastOk };
      return report(state);
    };

    // Proven ten days ago: a date, no reminder, and the line still says what it is.
    const fresh = proven('2026-12-09T17:05:00.000Z');
    expect(fresh.key_proof_age_seconds).toBe(10 * 86400 + 300);
    expect(fresh.key_proof_due).toBe(false);
    expect(formatStatus(fresh)).toContain('last proven to open the backups at 2026-12-09T17:05:00.000Z');
    expect(formatStatus(fresh)).not.toContain('go-live checklist (C2)');

    // Proven a hundred days ago: the reminder names the step and where the date is recorded. It does not change the verdict - a stale date is a
    // step nobody did, not evidence that the backups cannot be opened.
    const stale = proven('2026-09-10T17:05:00.000Z');
    expect(stale.key_proof_due).toBe(true);
    expect(stale.verdict).toBe(fresh.verdict);
    expect(stale.exit_code).toBe(fresh.exit_code);
    expect(formatStatus(stale)).toContain('more than 90 days ago');
    expect(formatStatus(stale)).toContain('go-live checklist (C2)');

    // No date at all: said in words, and not counted as due, because "never proven" and "proven too long ago" are different facts.
    const never = proven(null);
    expect(never.key_proof_age_seconds).toBeNull();
    expect(never.key_proof_due).toBe(false);
    expect(formatStatus(never)).toContain('no date is recorded, so C2 has nothing to point at');
  });

  it('is unhealthy when the key was proven wrong, even though the backups themselves are fine', () => {
    // A backup nobody can open is not a backup. The run succeeded, and the machine still cannot be restored from, so `status` is not allowed to say ok.
    const state = emptyState();
    state.last_tick_at = '2026-12-19T17:04:00.000Z';
    state.last_attempt = attempt();
    state.last_success = attempt();
    state.key_check = { checked_at: '2026-12-19T17:05:00.000Z', outcome: 'failed', reason: 'key-wrong', detail: null, key_path: 'E:/clinic-key/clinic-age.key', last_ok_at: null };

    const status = report(state);
    expect(status.verdict).toBe('ok');
    expect(status.key.outcome).toBe('failed');
    expect(status.exit_code).toBe(1);
    expect(formatStatus(status)).toContain('key-wrong');
  });

  it('is a plain sentence set, not a JSON blob, unless JSON was asked for', () => {
    const state = emptyState();
    state.last_tick_at = '2026-12-19T17:04:00.000Z';
    state.last_attempt = attempt();
    state.last_success = attempt();
    const text = formatStatus(report(state));
    expect(text.startsWith('clinic-recovery:')).toBe(true);
    expect(text.split('\n').length).toBeGreaterThan(1);
    expect(text).not.toContain('{');
  });

  it('has an exit code that a script can use', () => {
    expect(exitCodeFor({ verdict: 'ok', key: { outcome: 'ok' } })).toBe(0);
    expect(exitCodeFor({ verdict: 'ok', key: { outcome: 'absent' } })).toBe(0);
    expect(exitCodeFor({ verdict: 'ok', key: { outcome: 'failed' } })).toBe(1);
    expect(exitCodeFor({ verdict: 'failing', key: { outcome: 'ok' } })).toBe(1);
  });
});
