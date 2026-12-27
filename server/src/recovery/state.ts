/**
 * 079 (WP-06): what `clinic-recovery` knows about this installation, in one file, written by the service and nobody else.
 *
 * Why a file and not the database: the database is the thing that may be broken. A clinic whose PostgreSQL will not start still needs an answer to
 * "did last night's backup run", and the process that can give it is the one that is not allowed to depend on the database to answer.
 *
 * The write is temp-then-rename. A machine that loses power while this file is being written must come back with the previous state, not half a
 * document that reads as "no backups have ever run" - which is the shape of a silent failure, and the reason `readState` distinguishes a file that is
 * missing from one that is unreadable.
 */

import fs from 'fs';
import path from 'path';

export const STATE_VERSION = 1;

/**
 * Two failures in a row is a pattern, not a hiccup: one missed hour is a run that overlapped a reboot, two is a disk that is not there. This is the
 * number that turns "late" into "blocked" so the answer names the thing to fix.
 */
export const BLOCKED_AFTER_FAILURES = 2;

/**
 * How long past two intervals the state may sit before the service is assumed not to be running. Two intervals is the same window
 * `shared/backup-heartbeat.ts` calls stale, and the grace covers a slow hour rather than a dead service.
 */
export const STALL_GRACE_MINUTES = 10;

export type AttemptOutcome = 'success' | 'failed' | 'timed-out' | 'stopped-by-service';

/**
 * What a run covered. Written at backup time by whoever made the backup, never derived later from a count: a clinic with no documents and a backup that
 * excluded them both produce zero documents, and one is coverage while the other is a gap. `unknown` is a real answer and is never promoted to a wider
 * scope - not to documents, not to a default.
 */
export type AttemptScope = 'database_only' | 'database_and_documents' | 'unknown';

export interface Attempt {
  /**
   * The identity of this run, minted before the run starts and carried into the `backup_runs` row and the manifest. It is what makes a disagreement
   * between the records detectable instead of reconcilable, and it is deliberately not the id of any request that may have asked for the run.
   */
  attempt_id: string;
  scope: AttemptScope;
  /**
   * The destination this run wrote to, recorded with the run rather than read from the settings afterwards. After a destination change the setting says
   * where the next backup goes, and this says where this one went - two different facts that a screen must not merge.
   */
  target: string | null;
  started_at: string;
  finished_at: string;
  outcome: AttemptOutcome;
  /** The shell's own reason code (`backup-target`, `files-unencrypted`, …), carried through rather than paraphrased. */
  reason: string | null;
  detail: string | null;
  documents: number;
  exit_code: number | null;
  daily: boolean;
  duration_seconds: number;
}

export interface KeyCheck {
  checked_at: string;
  /** `absent` is the normal case: the private key lives on the clinic's media, not in the machine. */
  outcome: 'ok' | 'failed' | 'absent';
  reason: string | null;
  detail: string | null;
  key_path: string | null;
  /** The last time it answered OK. The go-live checklist asks for this date, so putting the stick away must not clear it. */
  last_ok_at: string | null;
}

export interface Rehearsal {
  started_at: string;
  finished_at: string;
  outcome: 'passed' | 'failed' | 'skipped';
  reason: string | null;
  /** The tool's own last line, when the reason is a code and the sentence that explains it belonged to psql or restore.sh. */
  detail?: string | null;
  restore_seconds: number | null;
  rpo_seconds: number | null;
  record_path: string | null;
}

export interface RecoveryState {
  version: number;
  installation_id: string | null;
  service_started_at: string | null;
  /** The last scheduled tick that ran, whatever it did. Its age is how a dead service is detected. */
  last_tick_at: string | null;
  /** The account the service process is actually running as, read from its own identity at startup. Null when it could not be read. */
  service_account: string | null;
  last_attempt: Attempt | null;
  last_success: Attempt | null;
  last_failure: Attempt | null;
  consecutive_failures: number;
  key_check: KeyCheck | null;
  rehearsal: Rehearsal | null;
  schedule: { next_due_at: string | null };
  target: { path: string | null; present: boolean | null; checked_at: string | null };
  last_skip: { at: string; kind: 'backup' | 'rehearsal'; reason: string } | null;
  /** The destination in force, and which document it came from. A status answer names its source rather than implying one. */
  settings: AppliedSettings;
  /** What the product has asked for and not yet had answered, so a queue that is not moving is visible. */
  requests: RequestSummary;
  /**
   * #960: what the last prune kept and what it removed, and why. A cap is a statement about how far back the safety net reaches, so it is published
   * beside the backup it describes rather than living only in a log an operator cannot read.
   */
  retention: RetentionRecord | null;
}

export interface RetentionRecord {
  /** When the decision was made and carried out. */
  at: string;
  policy: { hourly: number; daily: number; minCopies: number; sizeCapPercent: number };
  /** What the target held when the decision was made. */
  counts: { hourly: number; daily: number; total: number };
  /** The dates still kept, newest first: how far back the net reaches, in the form a person reads. */
  kept: string[];
  /** Each removal that happened, oldest first, with when and why. */
  removed: Array<{ path: string; kind: 'hourly' | 'daily'; taken_at: string; removed_at: string; reason: 'count' | 'size' }>;
  /** Removals that were decided and did not happen. Named, because a cap that silently did not run is a clinic believing it has room it has not. */
  failed: Array<{ path: string; error: string }>;
  size: { volumeBytes: number | null; capBytes: number | null; usedBytes: number; overCap: boolean; floorReached: boolean };
}

export interface AppliedSettings {
  path: string | null;
  source: 'config.json' | 'env' | 'none';
  updated_at: string | null;
  /** Set when the settings document exists but could not be read: the destination is then not configured, and this says why. */
  error: string | null;
  /** The destination is on the clinic data's own disk and the installer recorded that its operator accepted it (`settings.ts`). */
  same_device: boolean;
}

export interface RequestSummary {
  pending: number;
  expired: number;
  last: { request_id: string; operation: string; state: string; reason: string | null; decided_at: string } | null;
}

export const emptyState = (): RecoveryState => ({
  version: STATE_VERSION,
  installation_id: null,
  service_started_at: null,
  last_tick_at: null,
  service_account: null,
  last_attempt: null,
  last_success: null,
  last_failure: null,
  consecutive_failures: 0,
  key_check: null,
  rehearsal: null,
  schedule: { next_due_at: null },
  target: { path: null, present: null, checked_at: null },
  last_skip: null,
  settings: { path: null, source: 'none', updated_at: null, error: null, same_device: false },
  requests: { pending: 0, expired: 0, last: null },
  retention: null,
});

/**
 * An attempt written by a service that did not record an identity or a scope still has to read as an attempt. The identity becomes empty and the scope
 * `unknown`, which is the honest answer for a run whose coverage nobody recorded. Neither is invented from the documents count: zero documents is a
 * clinic with no documents as easily as it is a backup that left them out.
 */
const normalizeAttempt = (attempt: Attempt | null | undefined): Attempt | null => {
  if (!attempt) return null;
  return {
    ...attempt,
    attempt_id: typeof attempt.attempt_id === 'string' ? attempt.attempt_id : '',
    scope: attempt.scope === 'database_only' || attempt.scope === 'database_and_documents' ? attempt.scope : 'unknown',
    target: typeof attempt.target === 'string' ? attempt.target : null,
  };
};

/**
 * #351: two writers, one state file. The service holds the state it read when it started, and `clinic-recovery once` is a second process reading and
 * writing the same file - so a `once` run's increment could be written back over by the service's older copy, and two failures in a row read as one.
 * `blocked` arrives at `BLOCKED_AFTER_FAILURES`, so a lost increment is the difference between `failing` and the state that tells a clinic its backups
 * have stopped.
 *
 * Folding the file's copy in before writing fixes that without a lock: the newer attempt wins by its own `finished_at`, the failure counter never goes
 * backwards, and a success still resets it to zero, because a success is evidence the backup works.
 */
export const mergeState = (mine: RecoveryState, theirs: RecoveryState | null | undefined): RecoveryState => {
  if (!theirs) return mine;
  const finished = (attempt: Attempt | null) => (attempt ? Date.parse(attempt.finished_at) || 0 : 0);
  const newer = finished(theirs.last_attempt) > finished(mine.last_attempt);
  return {
    ...mine,
    last_attempt: newer ? theirs.last_attempt : mine.last_attempt,
    last_failure: newer ? theirs.last_failure : mine.last_failure,
    last_success: newer ? theirs.last_success : mine.last_success,
    // The counter travels with the attempt that set it: the writer that finished the newer attempt computed it from a state that already included the other
    // copy. Keeping the larger of the two would keep this process's stale count over a newer success, and a `once` run that worked would leave the next
    // failure reading as the one that blocks - a false "your backups have stopped" one failure after a backup that worked.
    consecutive_failures: newer ? theirs.consecutive_failures : mine.consecutive_failures,
  };
};

export interface StateRead {
  state: RecoveryState | null;
  readable: boolean;
  /** True when there is no file at all, which is a fresh installation rather than a damaged one. */
  missing: boolean;
  error: string | null;
}

export const readState = (file: string): StateRead => {
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return { state: null, readable: false, missing: true, error: `${file} does not exist yet` };
    return { state: null, readable: false, missing: false, error: `${file} could not be read: ${(error as Error).message}` };
  }
  try {
    const parsed = JSON.parse(raw) as RecoveryState;
    if (!parsed || typeof parsed !== 'object' || parsed.version !== STATE_VERSION) {
      return { state: null, readable: false, missing: false, error: `${file} is not a version ${STATE_VERSION} state document` };
    }
    // Absent sections are filled rather than trusted: a state written by an older service must not read as a state with no schedule.
    return {
      state: {
        ...emptyState(),
        ...parsed,
        schedule: { ...emptyState().schedule, ...parsed.schedule },
        target: { ...emptyState().target, ...parsed.target },
        settings: { ...emptyState().settings, ...parsed.settings },
        requests: { ...emptyState().requests, ...parsed.requests },
        // Absent in a state file written before #960, and absent is the honest answer: no prune has run on this installation yet.
        retention: parsed.retention ?? null,
        last_attempt: normalizeAttempt(parsed.last_attempt),
        last_success: normalizeAttempt(parsed.last_success),
        last_failure: normalizeAttempt(parsed.last_failure),
      },
      readable: true,
      missing: false,
      error: null,
    };
  } catch (error) {
    return { state: null, readable: false, missing: false, error: `${file} could not be parsed: ${(error as Error).message}` };
  }
};

export const writeState = (file: string, state: RecoveryState): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  // Rename over the old file: a reader sees the previous document or this one, never a half-written one.
  fs.renameSync(temporary, file);
};

export type Verdict = 'ok' | 'late' | 'failing' | 'blocked' | 'stalled' | 'never-run' | 'unreadable' | 'not-configured';

export interface VerdictResult {
  verdict: Verdict;
  /** One sentence per fact that led to it, in the order they decided it. */
  reasons: string[];
}

export interface VerdictInput {
  state: RecoveryState | null;
  readable: boolean;
  missing: boolean;
  now: Date;
  intervalMinutes: number;
  /** False on an installation with no backup disk (a demo installation), which is a different answer from a broken one. */
  targetConfigured: boolean;
}

const ageSeconds = (from: string | null, now: Date): number | null => {
  if (!from) return null;
  const at = new Date(from);
  if (Number.isNaN(at.getTime())) return null;
  return Math.max(0, Math.round((now.getTime() - at.getTime()) / 1000));
};

export const verdictOf = (input: VerdictInput): VerdictResult => {
  if (input.missing) {
    return { verdict: 'never-run', reasons: ['the recovery service has never written its state on this machine'] };
  }
  if (!input.readable || !input.state) {
    return { verdict: 'unreadable', reasons: ['the recovery service state cannot be read, so this machine cannot say whether it is backed up'] };
  }
  const state = input.state;
  if (!input.targetConfigured) {
    return {
      verdict: 'not-configured',
      reasons: ['this installation has no backup disk (a demo installation makes no backups), so there is nothing to report as healthy'],
    };
  }

  const lastTickAge = ageSeconds(state.last_tick_at, input.now);
  const stallAfter = input.intervalMinutes * 2 + STALL_GRACE_MINUTES;
  if (lastTickAge === null || lastTickAge > stallAfter * 60) {
    return {
      verdict: 'stalled',
      reasons: [
        state.last_tick_at === null
          ? 'the recovery service has not completed a scheduled tick yet'
          : `nothing has run for ${Math.round((lastTickAge ?? 0) / 60)} minutes, so the service that schedules backups is not running`,
      ],
    };
  }

  if (state.consecutive_failures >= BLOCKED_AFTER_FAILURES) {
    return {
      verdict: 'blocked',
      reasons: [
        `${state.consecutive_failures} backup runs in a row have failed`,
        state.last_failure?.reason ? `the last one failed with ${state.last_failure.reason}` : 'the last one gave no reason',
        state.last_failure?.detail ?? '',
      ].filter(Boolean),
    };
  }

  const lastFailure = state.last_failure;
  const lastSuccess = state.last_success;
  if (lastFailure && (!lastSuccess || new Date(lastFailure.finished_at).getTime() > new Date(lastSuccess.finished_at).getTime())) {
    return {
      verdict: 'failing',
      reasons: [
        `the last backup failed with ${lastFailure.reason ?? 'no reason given'}`,
        lastFailure.detail ?? '',
        lastSuccess ? `the newest good backup is ${Math.round((ageSeconds(lastSuccess.finished_at, input.now) ?? 0) / 60)} minutes old` : 'no backup has ever succeeded',
      ].filter(Boolean),
    };
  }

  if (!lastSuccess) {
    return { verdict: 'never-run', reasons: ['no backup run has completed on this machine'] };
  }

  const successAge = ageSeconds(lastSuccess.finished_at, input.now) ?? 0;
  if (successAge > input.intervalMinutes * 2 * 60) {
    return {
      verdict: 'late',
      reasons: [`the newest backup is ${Math.round(successAge / 60)} minutes old, and one is expected every ${input.intervalMinutes} minutes`],
    };
  }

  return { verdict: 'ok', reasons: [`the newest backup is ${Math.round(successAge / 60)} minutes old`] };
};
