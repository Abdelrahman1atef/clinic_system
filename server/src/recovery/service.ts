/**
 * 079 (WP-06): the service itself - one loop, one run at a time, and a state file that tells the truth about both.
 *
 * The loop is small on purpose. Everything that decides anything lives in a pure function next to it (`schedule.ts` decides when, `run.ts` decides what
 * the shell said, `state.ts` decides what that means), because the loop is the part that cannot be tested and the decisions are the part that must be.
 *
 * What it guarantees, and why each one is here:
 *
 *   - one run at a time. A second tick arriving while a run is going is recorded as `overlap` and does nothing: two `pg_dump`s at once is a slower
 *     backup and a target written by two runs;
 *   - a slot missed while the machine was off runs once when it comes back, not once per missed hour;
 *   - the heartbeat is written after every attempt from this state, so a service that stopped running goes stale rather than looking healthy;
 *   - a stop is a stop: the current child is terminated, the state is written, and the process exits 0 so WinSW does not read an orderly shutdown as
 *     a crash.
 */

import fs from 'fs';

import { buildChildEnv, type RecoveryConfig } from './config';
import { spawnChild, type SpawnFn } from './exec';
import { writeHeartbeat as writeHeartbeatFile } from './heartbeat';
import { absentKeyCheck, runKeyCheck } from './key-check';
import { runRehearsal, rehearsalDue } from './rehearsal';
import { runBackup } from './run';
import { dailyAt, isDue, nextDue } from './schedule';
import { emptyState, readState, writeState as writeStateFile, type Attempt, type RecoveryState } from './state';

export type Logger = (event: string, fields?: Record<string, unknown>) => void;

export interface ServiceDeps {
  config: RecoveryConfig;
  spawn?: SpawnFn;
  now: () => Date;
  fileExists: (file: string) => boolean;
  readState: (file: string) => ReturnType<typeof readState>;
  writeState: (file: string, state: RecoveryState) => void;
  writeHeartbeat: (file: string, state: RecoveryState) => boolean;
  log: Logger;
  /** Overridable for the loop: the real one waits, the test's does not. */
  sleep?: (ms: number) => Promise<void>;
  isStopping?: () => boolean;
}

export interface TickResult {
  ran: boolean;
  reason?: 'overlap' | 'not-configured';
  attempt?: Attempt;
}

export interface RecoveryService {
  tick: (options?: { daily?: boolean }) => Promise<TickResult>;
  current: () => RecoveryState;
}

export const createRecoveryService = (deps: ServiceDeps): RecoveryService => {
  const spawn = deps.spawn ?? spawnChild;
  let state: RecoveryState = deps.readState(deps.config.statePath).state ?? emptyState();
  let busy = false;

  const persist = (): void => {
    deps.writeState(deps.config.statePath, state);
  };

  const tick = async (options: { daily?: boolean } = {}): Promise<TickResult> => {
    const now = deps.now();
    if (!deps.config.targetWindowsPath) {
      // A demo installation makes no backups. Running the shell anyway would fail at its first required variable and page somebody about an
      // installation that was never meant to have a backup. The slot still moves on: a tick that did nothing must not leave the schedule pointing at
      // the past, or the loop asks again immediately and spins at full speed on a machine with nothing to do.
      state.last_skip = { at: now.toISOString(), kind: 'backup', reason: 'not-configured' };
      state.schedule.next_due_at = nextDue(now).due.toISOString();
      persist();
      deps.log('tick_skipped', { reason: 'not-configured' });
      return { ran: false, reason: 'not-configured' };
    }
    if (busy) {
      // The run that is going will set the slot when it finishes. This one moves it on as well, so a run that outlives its own slot cannot make the
      // loop ask for another tick every minute until it returns.
      state.last_skip = { at: now.toISOString(), kind: 'backup', reason: 'overlap' };
      state.schedule.next_due_at = nextDue(now).due.toISOString();
      persist();
      deps.log('tick_skipped', { reason: 'overlap' });
      return { ran: false, reason: 'overlap' };
    }

    busy = true;
    try {
      state.last_tick_at = now.toISOString();
      const daily = options.daily ?? false;
      deps.log('backup_started', { daily, target: deps.config.targetWindowsPath });

      const attempt = await runBackup(
        {
          bash: deps.config.bashExe,
          script: deps.config.backupScript,
          args: daily ? ['--daily'] : [],
          env: buildChildEnv(deps.config, process.env),
          timeoutMs: deps.config.backupTimeoutMs,
          now: deps.now,
          startedAt: now,
          daily,
        },
        spawn,
      );

      state.last_attempt = attempt;
      if (attempt.outcome === 'success') {
        state.last_success = attempt;
        state.consecutive_failures = 0;
      } else {
        state.last_failure = attempt;
        state.consecutive_failures += 1;
      }
      state.target = { path: deps.config.targetWindowsPath, present: deps.fileExists(deps.config.targetWindowsPath), checked_at: deps.now().toISOString() };
      // The heartbeat goes out before the key check and the rehearsal: those can take minutes, and the backup's own outcome is the fact the clinic
      // reads first.
      deps.writeHeartbeat(deps.config.heartbeatPath, state);
      deps.log(attempt.outcome === 'success' ? 'backup_finished' : 'backup_failed', {
        outcome: attempt.outcome,
        reason: attempt.reason,
        detail: attempt.detail,
        documents: attempt.documents,
        duration_seconds: attempt.duration_seconds,
      });

      state.key_check = await checkKey();
      if (daily && rehearsalDue(state, deps.now(), deps.config.rehearsalEveryDays)) {
        state.rehearsal = await rehearse();
      }

      state.schedule.next_due_at = nextDue(deps.now()).due.toISOString();
      persist();
      return { ran: true, attempt };
    } finally {
      busy = false;
    }
  };

  const checkKey = async () => {
    const key = deps.config.keyFile;
    const target = deps.config.targetBashPath;
    if (!key || !target || !deps.fileExists(key)) {
      const record = absentKeyCheck(deps.now(), key, state.key_check);
      deps.log('key_check', { outcome: record.outcome, reason: record.reason });
      return record;
    }
    const record = await runKeyCheck(
      {
        bash: deps.config.bashExe,
        script: deps.config.checkKeyScript,
        keyPath: key,
        target,
        env: buildChildEnv(deps.config, process.env),
        timeoutMs: deps.config.keyCheckTimeoutMs,
        now: deps.now,
        previous: state.key_check,
      },
      spawn,
    );
    deps.log('key_check', { outcome: record.outcome, reason: record.reason, last_ok_at: record.last_ok_at });
    return record;
  };

  const rehearse = async () => {
    const key = deps.config.keyFile;
    if (!key || !deps.fileExists(key)) {
      // The rehearsal needs the private key, and the key is not on this machine by design. Recorded as skipped with its reason, so the answer is
      // "not run since <date>, because the key was not in the machine" rather than an implied success.
      const record = {
        started_at: deps.now().toISOString(),
        finished_at: deps.now().toISOString(),
        outcome: 'skipped' as const,
        reason: 'key-absent',
        restore_seconds: null,
        rpo_seconds: null,
        record_path: null,
      };
      deps.log('rehearsal_skipped', { reason: 'key-absent' });
      return record;
    }
    const record = await runRehearsal({ config: deps.config, env: buildChildEnv(deps.config, process.env), spawn, now: deps.now, log: deps.log });
    deps.log('rehearsal', { outcome: record.outcome, reason: record.reason });
    return record;
  };

  return { tick, current: () => state };
};

export interface LoopDeps extends ServiceDeps {
  sleep: (ms: number) => Promise<void>;
  isStopping: () => boolean;
}

/** The wait between checks: a minute, so a stop is answered inside a minute, and so a clock that jumped is noticed within one. */
export const LOOP_POLL_MS = 60 * 1000;

export const runServiceLoop = async (deps: LoopDeps): Promise<void> => {
  const service = createRecoveryService(deps);
  const initial = service.current();
  if (initial.service_started_at === null) {
    initial.service_started_at = deps.now().toISOString();
    initial.installation_id = deps.config.installationId;
    deps.writeState(deps.config.statePath, initial);
  }
  deps.log('service_started', { installation: deps.config.installationId, target: deps.config.targetWindowsPath });

  while (!deps.isStopping()) {
    const state = service.current();
    let due = true;
    try {
      due = isDue(state.schedule.next_due_at, deps.now());
    } catch (error) {
      // A slot that cannot be read is a reason to run now and write a good one, not a reason to stop backing up.
      deps.log('schedule_unreadable', { slot: state.schedule.next_due_at, error: (error as Error).message });
      due = true;
    }

    if (due) {
      const daily = dailyAt(state.schedule.next_due_at, deps.now());
      try {
        await service.tick({ daily });
      } catch (error) {
        // A tick that threw still has to leave the loop alive: the next hour must be attempted even if this one could not be.
        deps.log('tick_threw', { error: (error as Error).message });
        state.schedule.next_due_at = nextDue(deps.now()).due.toISOString();
        deps.writeState(deps.config.statePath, state);
      }
      continue;
    }

    const untilDue = state.schedule.next_due_at ? new Date(state.schedule.next_due_at).getTime() - deps.now().getTime() : 0;
    await deps.sleep(Math.max(1000, Math.min(LOOP_POLL_MS, untilDue)));
  }

  deps.log('service_stopping', {});
};

export const defaultReadState = readState;
export const defaultWriteState = writeStateFile;
export const defaultWriteHeartbeat = writeHeartbeatFile;
export const defaultFileExists = (file: string): boolean => {
  try {
    fs.accessSync(file, fs.constants.R_OK);
    return true;
  } catch {
    return false;
  }
};
