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
 *   - a stop is a stop: the running child is held (see `SpawnHooks`) and terminated when the service is asked to stop, so `pg_dump` and `rclone` are
 *     not left as orphans writing into a backup nobody will finish. The run is recorded as `stopped-by-service`, which is neither a success nor a
 *     failure: nothing said the backup was wrong, and the next scheduled run is the one that reports. WinSW's `stoptimeout` (30s) is what kills the
 *     process if even that does not return.
 */

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

import { buildChildEnv, type RecoveryConfig } from './config';
import { spawnChild, type SpawnFn } from './exec';
import { writeHeartbeat as writeHeartbeatFile } from './heartbeat';
import { policyFromSources, retainOnTarget, type RetentionPolicy } from './retention';
import { absentKeyCheck, runKeyCheck } from './key-check';
import { runRehearsal, rehearsalDue } from './rehearsal';
import { answerBackupNow, answerRestore, applyDestinationRequest } from './apply';
import { buildBackupIndex, backupIndexPath, writeBackupIndex } from './backup-index';
import { listRecords, readJournal, resolveInterrupted, restoreInProgress, restoreSql, runRestore, viewOf, type RestoreDeps } from './restore';
import { windowsWriters } from './writers';
import { claimedDir, claimRequest, countExpired, ensureRequestDirs, expireUnclaimed, latestResult, listPending, retireClaimed, writeResult, type PendingRequest } from './requests';
import { runBackup } from './run';
import { resolveSettings, settingsPath } from './settings';
import { buildProductStatus, productStatusDirectory, productStatusPath, writeProductStatus } from './statusfile';
import { HOURLY_INTERVAL_MINUTES, dailyAt, isDue, nextDue } from './schedule';
import {
  emptyState,
  mergeState,
  readState,
  verdictOf,
  writeState as writeStateFile,
  type Attempt,
  type AttemptOutcome,
  type RecoveryState,
} from './state';

export type Logger = (event: string, fields?: Record<string, unknown>) => void;

/**
 * The log line a run leaves, one per run, by what the run was.
 *
 * It is a table rather than a ternary because the third case exists: a run stopped by the service is not a failure, and the log said it was. `failed` and
 * `timed-out` share a line because the shell's own output already says which, and `backup_failed` is the event `backup.sh` writes for both. The type
 * is `Record<AttemptOutcome, string>`, so a fifth outcome is a compile error here rather than a run that logs `backup_failed` by falling through.
 */
export const RUN_EVENT: Record<AttemptOutcome, string> = {
  success: 'backup_finished',
  failed: 'backup_failed',
  'timed-out': 'backup_failed',
  'stopped-by-service': 'backup_interrupted',
};

export interface ServiceDeps {
  config: RecoveryConfig;
  spawn?: SpawnFn;
  now: () => Date;
  fileExists: (file: string) => boolean;
  readState: (file: string) => ReturnType<typeof readState>;
  writeState: (file: string, state: RecoveryState) => void;
  writeHeartbeat: (file: string, state: RecoveryState) => boolean;
  /**
   * #960: the retention numbers the clinic has set, from its settings document. Optional so every existing caller and test keeps working - an
   * installation that never set them runs the product's defaults.
   */
  retentionSettings?: () => Partial<RetentionPolicy> | null;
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
  /** Terminates the run in progress, if there is one. The run records itself as `stopped-by-service`. */
  stop: () => void;
  /**
   * Replace the configuration in force, and record where the destination came from. Called between runs, never during one: the loop resolves the
   * settings document at the top of an iteration and hands the result here, so a change made while a backup is going waits for it to finish.
   */
  reconfigure: (next: RecoveryConfig, applied: RecoveryState['settings']) => void;
  /** Record what the product has asked for and not yet had answered, so a queue that is not moving is visible in `status`. */
  noteRequests: (summary: RecoveryState['requests']) => void;
}

export const createRecoveryService = (deps: ServiceDeps): RecoveryService => {
  const spawn = deps.spawn ?? spawnChild;
  // The configuration in force. It is replaced between runs when the settings document changes, and never during one: a run that started against one
  // destination finishes against it, and the artifact records the destination it was written to.
  let config = deps.config;
  let state: RecoveryState = deps.readState(config.statePath).state ?? emptyState();
  let busy = false;
  // The child that is running, if one is. Held so a service stop can end it rather than leaving it to be orphaned by WinSW's own kill.
  let running: { kill: () => void } | null = null;
  let stopping = false;

  /** Every spawn goes through here, so the handle is held for every child and not only for the backup. */
  const spawnHeld: SpawnFn = (input, hooks) =>
    spawn(input, {
      onSpawn: (child) => {
        running = child;
        if (stopping) child.kill();
        if (hooks && hooks.onSpawn) hooks.onSpawn(child);
      },
    });

  const stop = (): void => {
    stopping = true;
    if (running) {
      running.kill();
      deps.log('run_terminated', { reason: 'the service was asked to stop' });
    }
  };

  const persist = (): void => {
    deps.writeState(config.statePath, state);
  };

  const tick = async (options: { daily?: boolean } = {}): Promise<TickResult> => {
    const now = deps.now();
    if (restoreInProgress(config)) {
      // A restore renames the database this dump would be taken from. Backing up across that boundary produces an archive of a database that no
      // longer has that name, so the slot is skipped and the next one runs once the restore is finished.
      state.last_skip = { at: now.toISOString(), kind: 'backup', reason: 'restore-in-progress' };
      state.schedule.next_due_at = nextDue(now).due.toISOString();
      persist();
      deps.log('tick_skipped', { reason: 'restore-in-progress' });
      return { ran: false, reason: 'overlap' };
    }
    if (!config.targetWindowsPath) {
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
      // Minted here, before anything runs: the identity exists even when the run is killed before the shell can write its row, so the record of an
      // attempt is never anonymous.
      const attemptId = crypto.randomUUID();
      deps.log('backup_started', { daily, target: config.targetWindowsPath, attempt_id: attemptId });

      const attempt = await runBackup(
        {
          bash: config.bashExe,
          script: config.backupScript,
          args: daily ? ['--daily'] : [],
          env: buildChildEnv(config, process.env),
          timeoutMs: config.backupTimeoutMs,
          now: deps.now,
          startedAt: now,
          daily,
          attemptId,
          target: config.targetWindowsPath,
        },
        spawnHeld,
      );

      // #351: fold in what the file holds now before recording this run's outcome, so a `once` run's increment is not written back over by this process's
      // older copy - two failures in a row must read as two, or `blocked` never arrives on a machine whose disk has gone.
      state = mergeState(state, deps.readState(config.statePath).state);
      state.last_attempt = attempt;
      if (attempt.outcome === 'success') {
        state.last_success = attempt;
        state.consecutive_failures = 0;
      } else if (attempt.outcome === 'stopped-by-service') {
        // Neither a success nor a failure. A service stop is not evidence that the backup is broken, and counting it would flip a healthy machine to
        // `failing` after two ordinary restarts. It is in the state and the log, and the next scheduled run is the one that reports. Its log line is
        // written below with every other outcome, once, from RUN_EVENT - a stop used to be logged twice, the second time as `backup_failed`.
      } else {
        state.last_failure = attempt;
        state.consecutive_failures += 1;
      }
      state.target = { path: config.targetWindowsPath, present: deps.fileExists(config.targetWindowsPath), checked_at: deps.now().toISOString() };
      // The heartbeat goes out before the key check and the rehearsal: those can take minutes, and the backup's own outcome is the fact the clinic
      // reads first. An interrupted run writes nothing: there is no outcome to report, and a `failed` heartbeat for an orderly stop is a false alarm.
      if (attempt.outcome !== 'stopped-by-service') deps.writeHeartbeat(config.heartbeatPath, state);
      // #960: the prune runs after a run that wrote a copy, and its outcome is published beside the backup it describes. It runs on every tick and
      // not only on success: a target that is over its cap because a backup just failed is still over its cap, and a clinic that cannot back up is the
      // one that needs the room most. A target that is not there is not pruned and not reported as if it were.
      if (config.targetWindowsPath && deps.fileExists(config.targetWindowsPath)) {
        const policy = policyFromSources({ settings: deps.retentionSettings?.() ?? null, env: process.env });
        const outcome = retainOnTarget(config.targetWindowsPath, policy, deps.now);
        state.retention = {
          at: outcome.plan.plannedAt,
          policy: outcome.plan.policy,
          counts: outcome.plan.counts,
          kept: outcome.plan.keptDates,
          removed: outcome.removed.map((entry) => ({
            path: entry.path,
            kind: entry.kind,
            taken_at: entry.taken_at,
            removed_at: entry.removed_at,
            reason: entry.reason,
          })),
          failed: outcome.failed.map((entry) => ({ path: entry.path, error: entry.error })),
          size: {
            volumeBytes: outcome.plan.size.volumeBytes,
            capBytes: outcome.plan.size.capBytes,
            usedBytes: outcome.plan.size.usedBytesAfter,
            overCap: outcome.plan.size.overCap,
            floorReached: outcome.plan.size.floorReached,
          },
        };
        if (outcome.removed.length > 0 || outcome.failed.length > 0) {
          deps.log('retention', {
            kept: outcome.plan.counts,
            removed: outcome.removed.length,
            failed: outcome.failed.length,
            over_cap: outcome.plan.size.overCap,
            floor_reached: outcome.plan.size.floorReached,
          });
        }
      }
      deps.log(RUN_EVENT[attempt.outcome], {
        outcome: attempt.outcome,
        attempt_id: attempt.attempt_id,
        scope: attempt.scope,
        reason: attempt.reason,
        detail: attempt.detail,
        documents: attempt.documents,
        duration_seconds: attempt.duration_seconds,
      });

      if (attempt.outcome === 'stopped-by-service') {
        state.schedule.next_due_at = nextDue(deps.now()).due.toISOString();
        persist();
        return { ran: true, attempt };
      }

      state.key_check = await checkKey();
      if (daily && rehearsalDue(state, deps.now(), config.rehearsalEveryDays)) {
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
    const key = config.keyFile;
    const target = config.targetBashPath;
    if (!key || !target || !deps.fileExists(key)) {
      const record = absentKeyCheck(deps.now(), key, state.key_check);
      deps.log('key_check', { outcome: record.outcome, reason: record.reason });
      return record;
    }
    const record = await runKeyCheck(
      {
        bash: config.bashExe,
        script: config.checkKeyScript,
        keyPath: key,
        target,
        env: buildChildEnv(config, process.env),
        timeoutMs: config.keyCheckTimeoutMs,
        now: deps.now,
        previous: state.key_check,
      },
      spawnHeld,
    );
    deps.log('key_check', { outcome: record.outcome, reason: record.reason, last_ok_at: record.last_ok_at });
    return record;
  };

  const rehearse = async () => {
    const key = config.keyFile;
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
    const record = await runRehearsal({ config, env: buildChildEnv(config, process.env), spawn: spawnHeld, now: deps.now, log: deps.log });
    deps.log('rehearsal', { outcome: record.outcome, reason: record.reason });
    return record;
  };

  const reconfigure = (next: RecoveryConfig, applied: RecoveryState['settings']): void => {
    config = next;
    state.settings = applied;
  };

  const noteRequests = (summary: RecoveryState['requests']): void => {
    state.requests = summary;
  };

  return { tick, current: () => state, stop, reconfigure, noteRequests };
};

export interface LoopDeps extends ServiceDeps {
  sleep: (ms: number) => Promise<void>;
  isStopping: () => boolean;
  /**
   * The account this process is running as, read from its own identity. Optional so a test does not have to shell out, and best effort in production:
   * a null account is a missing fact, not a failure.
   */
  readAccount?: () => Promise<string | null> | string | null;
  /** Called once the service exists, so a signal handler can terminate the run in progress instead of waiting for WinSW's timeout. */
  register?: (service: RecoveryService) => void;
}

/** The wait between checks: a minute, so a stop is answered inside a minute, and so a clock that jumped is noticed within one. */
export const LOOP_POLL_MS = 60 * 1000;

/**
 * Claim every unclaimed request, oldest first. The rename inside `claimRequest` is the claim, so a second consumer cannot run the same request; what
 * comes back is what this process owns and must answer.
 */
const claimPending = (deps: LoopDeps, now: Date): PendingRequest[] => {
  const recoveryDir = deps.config.recoveryDir;
  expireUnclaimed(recoveryDir, now);
  const claimed: PendingRequest[] = [];
  for (const pending of listPending(recoveryDir)) {
    const request = claimRequest(recoveryDir, pending);
    if (request) claimed.push({ file: path.join(claimedDir(recoveryDir), path.basename(pending.file)), request });
  }
  return claimed;
};

/**
 * The retention numbers a clinic has set, from the settings document the product writes (#960). Null when the document has none, which leaves the
 * environment and the product's defaults to answer - and an unreadable document is not an instruction to keep nothing.
 */
export const retentionSettingsFrom = (settingsFile: string): Partial<RetentionPolicy> | null => {
  try {
    const parsed = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) as { retention?: Partial<RetentionPolicy> };
    return parsed?.retention ?? null;
  } catch {
    return null;
  }
};

export const runServiceLoop = async (deps: LoopDeps): Promise<void> => {
  const settingsFile = settingsPath(deps.config.recoveryDir);
  // #960: the retention numbers live in the same settings document the destination does, so the service reads them from there on every tick and a clinic
  // that changes them on its own screen does not need a new build. Absent - or unreadable - means the product's defaults, never "keep nothing".
  const service = createRecoveryService({ ...deps, retentionSettings: deps.retentionSettings ?? (() => retentionSettingsFrom(settingsFile)) });
  if (deps.register) deps.register(service);
  ensureRequestDirs(deps.config.recoveryDir);
  const spawn = deps.spawn ?? spawnChild;

  // Resolved before the first tick, so a machine that has never had a settings document gets one seeded from `.env` and the state records where the
  // destination came from rather than leaving it to be inferred from a log line.
  let resolved = resolveSettings({ config: deps.config, settingsFile, now: deps.now() });
  service.reconfigure(resolved.config, resolved.applied);

  // Asked once, of the process itself. The service definition's account is a statement of intent; this is the fact the proof compares against.
  const account = deps.readAccount ? await deps.readAccount() : null;

  const initial = service.current();
  if (initial.service_started_at === null) {
    initial.service_started_at = deps.now().toISOString();
    initial.installation_id = deps.config.installationId;
  }
  initial.service_account = account;
  deps.writeState(deps.config.statePath, initial);

  /**
   * Publish what the product reads, after every attempt, every answered request and every settings change. One file, one shape, written atomically: the
   * API is granted read on this and nothing else in the recovery directory.
   */
  const publishStatus = (): void => {
    fs.mkdirSync(productStatusDirectory(deps.config.recoveryDir), { recursive: true });
    // T092: the backups a person may restore from, and what a restore would need before it could start. Published beside the status document and read
    // by the product the same way: one directory, one grant, and no key needed to say what a backup covered.
    const index = buildBackupIndex({
      targetWindowsPath: resolved.config.targetWindowsPath,
      keyFile: resolved.config.keyFile,
      ownerUrl: (resolved.config.env.DATABASE_MIGRATION_URL ?? '').trim(),
      now: deps.now(),
    });
    writeBackupIndex(backupIndexPath(deps.config.recoveryDir), index);
    const journal = readJournal(deps.config).record;
    const restoreView = journal ? viewOf(journal) : (listRecords(deps.config, 1)[0] ? viewOf(listRecords(deps.config, 1)[0]) : null);
    const current = service.current();
    const verdict = verdictOf({
      state: current,
      readable: true,
      missing: false,
      now: deps.now(),
      intervalMinutes: HOURLY_INTERVAL_MINUTES,
      targetConfigured: resolved.config.targetWindowsPath !== null,
    });
    writeProductStatus(
      productStatusPath(deps.config.recoveryDir),
      buildProductStatus({ state: current, verdict: verdict.verdict, reasons: verdict.reasons, account, now: deps.now(), restore: restoreView }),
    );
  };
  /** The statements and children a restore needs, built against the configuration in force when it starts. */
  const restoreDeps = (configuration: RecoveryConfig): RestoreDeps => ({
    config: configuration,
    env: process.env,
    spawn,
    // #1034: the clinic's own processes are stopped for the length of a restore, because the pool they hold is what makes a rename land under
    // a live connection. Off Windows there is no `sc.exe` and nothing to stop, and the field stays absent - the restore behaves as it did.
    writers: process.platform === 'win32' ? windowsWriters({ spawn, env: process.env }) : undefined,
    sql: restoreSql({ config: configuration, env: process.env, spawn }),
    now: deps.now,
    log: deps.log,
    apiReady: async () => {
      const port = (configuration.env.PORT ?? '5000').trim() || '5000';
      try {
        const response = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(5000) });
        return response.ok;
      } catch {
        // A machine where the API is not answering is a fact to record, not a reason to fail a restore whose data already verified.
        return null;
      }
    },
  });

  // A journal a previous process left behind is resolved before anything else: the live database name is either free or holding the restored copy, and
  // only the journal says which. A restore that died mid-swap is finished or put back here, not left for a person to discover.
  const resolvedRestore = await resolveInterrupted(restoreDeps(resolved.config));
  if (resolvedRestore) deps.log('restore_resolved_on_start', { restore_id: resolvedRestore.record.restore_id, phase: resolvedRestore.record.phase });

  publishStatus();
  deps.log('service_started', {
    installation: deps.config.installationId,
    target: resolved.config.targetWindowsPath,
    settings_source: resolved.applied.source,
    settings_error: resolved.applied.error,
  });

  while (!deps.isStopping()) {
    const now = deps.now();
    // A snapshot, not the live object: `reconfigure` and `noteRequests` mutate the state in place, so a reference would make every comparison below
    // compare a value with itself and the state file would only ever be written by a run.
    const live = service.current();
    const before = { settings: JSON.stringify(live.settings), requests: JSON.stringify(live.requests), nextDueAt: live.schedule.next_due_at };

    // 1. The settings document, re-resolved at the top of the iteration and never during a run: a run that started against one destination finishes
    //    against it, and the artifact records the destination it was written to.
    resolved = resolveSettings({ config: resolved.config, settingsFile, now });
    service.reconfigure(resolved.config, resolved.applied);

    // 2. Requests. A destination change is decided and written here; a backup is answered after the run it asks for, so its reply can name the run.
    const claimed = claimPending(deps, now);
    const backups: PendingRequest[] = [];
    const restores: PendingRequest[] = [];
    for (const entry of claimed) {
      if (entry.request.operation === 'restore') {
        restores.push(entry);
        continue;
      }
      if (entry.request.operation === 'set_destination') {
        const applied = await applyDestinationRequest({ config: resolved.config, settingsFile, spawn, now: deps.now, log: deps.log }, entry.request);
        if (applied.settings) {
          resolved = {
            config: applied.config,
            applied: {
              path: applied.settings.target,
              source: 'config.json',
              updated_at: applied.settings.updated_at,
              error: null,
              same_device: applied.settings.same_device,
            },
            settings: applied.settings,
          };
          service.reconfigure(resolved.config, resolved.applied);
        }
        writeResult(deps.config.recoveryDir, applied.result);
        retireClaimed(deps.config.recoveryDir, entry.request.request_id);
        continue;
      }
      backups.push(entry);
    }

    // 2b. A restore holds the installation for its whole duration: it is run here, between runs, and the loop does nothing else until it is answered.
    //     A second restore in the same queue is answered as not run rather than started on top of the first.
    for (const [position, entry] of restores.entries()) {
      let outcome: Awaited<ReturnType<typeof runRestore>>['record'] | null = null;
      if (position === 0) {
        const ran = await runRestore(restoreDeps(resolved.config), {
          request_id: entry.request.request_id,
          artifact: entry.request.value ?? '',
          operator: entry.request.operator ?? entry.request.requested_by ?? 'unknown',
          reason: entry.request.reason ?? 'restore requested in the product',
          requested_by: entry.request.requested_by,
          point_in_time: new Date().toISOString(),
        });
        outcome = ran.record;
        deps.log('restore_request_answered', { request_id: entry.request.request_id, restore_id: ran.record.restore_id, phase: ran.record.phase });
      }
      writeResult(deps.config.recoveryDir, answerRestore(entry.request, outcome, deps.now(), resolved.config.targetWindowsPath));
      retireClaimed(deps.config.recoveryDir, entry.request.request_id);
    }
    if (restores.length > 0) {
      publishStatus();
      // The restore took minutes and the schedule moved on while it ran: the next iteration asks whether a backup is due, with a fresh clock.
      continue;
    }

    // 3. Due: the schedule, or a request that asked for a backup now. A request is honoured between runs like everything else, and if a run is already
    //    going the tick reports `overlap` and the request is answered with that rather than left unanswered.
    let due = backups.length > 0;
    if (!due) {
      try {
        due = isDue(before.nextDueAt, now);
      } catch (error) {
        // A slot that cannot be read is a reason to run now and write a good one, not a reason to stop backing up.
        deps.log('schedule_unreadable', { slot: before.nextDueAt, error: (error as Error).message });
        due = true;
      }
    }

    if (due) {
      const daily = dailyAt(before.nextDueAt, now);
      try {
        const outcome = await service.tick({ daily });
        for (const entry of backups) {
          const attempt = outcome.attempt ?? null;
          writeResult(deps.config.recoveryDir, answerBackupNow(entry.request, attempt, deps.now(), resolved.config.targetWindowsPath));
          retireClaimed(deps.config.recoveryDir, entry.request.request_id);
        }
      } catch (error) {
        // A tick that threw still has to leave the loop alive: the next hour must be attempted even if this one could not be. The requests it was
        // going to answer are answered with the failure, because a request that vanishes is worse than one that says it did not run.
        deps.log('tick_threw', { error: (error as Error).message });
        const state = service.current();
        state.schedule.next_due_at = nextDue(deps.now()).due.toISOString();
        for (const entry of backups) {
          writeResult(deps.config.recoveryDir, answerBackupNow(entry.request, null, deps.now(), resolved.config.targetWindowsPath));
          retireClaimed(deps.config.recoveryDir, entry.request.request_id);
        }
        deps.writeState(deps.config.statePath, state);
      }
    }

    // 4. What the product has asked for and not yet had answered, kept where `status` can read it. Written only when it changed: this loop runs every
    //    minute and a state file rewritten every minute is a file that hides the moments it did not change.
    const last = latestResult(deps.config.recoveryDir);
    const summary = {
      pending: listPending(deps.config.recoveryDir).length,
      expired: countExpired(deps.config.recoveryDir),
      last: last ? { request_id: last.request_id, operation: last.operation, state: last.state, reason: last.reason, decided_at: last.decided_at } : null,
    };
    const state = service.current();
    const changed =
      JSON.stringify(state.settings) !== before.settings || JSON.stringify(summary) !== before.requests || claimed.length > 0 || restores.length > 0;
    service.noteRequests(summary);
    if (changed) deps.writeState(deps.config.statePath, state);
    if (changed || due) publishStatus();

    if (due) continue;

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
