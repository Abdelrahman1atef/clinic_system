/**
 * 079 (WP-06): the one answer an operator gets from a clinic machine.
 *
 * "Is this installation healthy?" has one useful answer, and it is not a list of numbers: it is a verdict, the sentence that produced it, and the two
 * facts an operator acts on next (when the newest good backup was, and whether the key that opens it has ever been proven). The exit code is part of
 * the contract because the installer and the CI job both need to fail on it - a machine that prints "failing" and exits 0 is a machine that gets
 * waved through.
 *
 * The verdict itself is `state.ts`'s, which is pure and tested on its own. This file adds the two things that need the filesystem: whether the disk
 * is there right now, and whether the key media is readable.
 */

import type { RecoveryConfig } from './config';
import { countExpired, latestResult, listPending } from './requests';
import { HOURLY_INTERVAL_MINUTES } from './schedule';
import { readSettings, type RecoverySettings } from './settings';
import { verdictOf, type Rehearsal, type RecoveryState, type StateRead, type Verdict } from './state';

export interface StatusInput {
  config: RecoveryConfig;
  now: Date;
  read: StateRead;
  fileExists: (file: string) => boolean;
  /** The settings document, read live rather than from the state: a status answer from a machine whose service is stopped still has to say where the
   *  next backup would go, and the state's copy of it would be as old as the service. */
  settingsFile: string;
}

/**
 * #212: T038-01 asks for one key pair held off the host **and** a recovery step, and the go-live checklist's C2 records the date `check-key.sh`
 * last answered `OK` against the clinic's own disk. A date nobody re-checks is not a step, so the status line carries the interval the clinic
 * promised - a quarter, the same cadence as the restore drill - and says when the proof is due. It is a reminder, not a verdict: a stale date
 * does not mean the backups are unreadable, so it changes no exit code.
 */
export const KEY_PROOF_INTERVAL_DAYS = 90;

export interface StatusReport {
  verdict: Verdict;
  reasons: string[];
  exit_code: 0 | 1;
  state: RecoveryState | null;
  readable: boolean;
  missing: boolean;
  last_success_age_seconds: number | null;
  last_failure: { finished_at: string; age_seconds: number; reason: string; detail: string | null } | null;
  key: { outcome: 'ok' | 'failed' | 'absent' | 'unknown'; last_ok_at: string | null; reason: string | null; key_path: string | null };
  /** How long ago the key was last proven to open the backups; null when no date is recorded on this machine (#212). */
  key_proof_age_seconds: number | null;
  /** True only when a date is recorded and it is older than the promised quarter - a missing date is said in words, not counted as due. */
  key_proof_due: boolean;
  rehearsal: Rehearsal | null;
  target: { path: string | null; present: boolean };
  heartbeat_path: string;
  next_due_at: string | null;
  interval_minutes: number;
  /**
   * The destination in force and where it came from. `source` names the document rather than implying one, and `error` is set when the document exists
   * but could not be read - in which case the destination is not configured, and saying so is the answer.
   */
  settings: { file: string; target: string | null; source: 'config.json' | 'env' | 'none'; updated_at: string | null; updated_by: string | null; error: string | null };
  /** What the product has asked for and not yet had answered. A queue that is not moving is visible here rather than inferred from a blank screen. */
  requests: { directory: string; pending: number; expired: number; last: { request_id: string; operation: string; state: string; reason: string | null; decided_at: string } | null };
  /**
   * #960: what the backup disk keeps - the counts, the dates kept and every removal with its reason. The same record the published status carries, in the
   * answer an operator gets from `clinic-recovery status`, so the two surfaces cannot say different things about how far back the safety net reaches.
   */
  retention: RecoveryState['retention'];
}

const ageSeconds = (from: string | null, now: Date): number | null => {
  if (!from) return null;
  const at = new Date(from);
  if (Number.isNaN(at.getTime())) return null;
  return Math.max(0, Math.round((now.getTime() - at.getTime()) / 1000));
};

export const buildStatus = (input: StatusInput): StatusReport => {
  const state = input.read.state;
  const target = input.config.targetWindowsPath;
  const verdict = verdictOf({
    state,
    readable: input.read.readable,
    missing: input.read.missing,
    now: input.now,
    intervalMinutes: HOURLY_INTERVAL_MINUTES,
    targetConfigured: target !== null,
  });

  const lastFailure = state?.last_failure ?? null;
  const key = state?.key_check ?? null;
  const settingsRead = readSettings(input.settingsFile);
  const settings: RecoverySettings | null = settingsRead.settings;
  const lastRequest = latestResult(input.config.recoveryDir);

  const report: StatusReport = {
    verdict: verdict.verdict,
    reasons: verdict.reasons,
    exit_code: 0,
    state,
    readable: input.read.readable,
    missing: input.read.missing,
    last_success_age_seconds: ageSeconds(state?.last_success?.finished_at ?? null, input.now),
    last_failure: lastFailure
      ? {
          finished_at: lastFailure.finished_at,
          age_seconds: ageSeconds(lastFailure.finished_at, input.now) ?? 0,
          reason: lastFailure.reason ?? 'unrecorded',
          detail: lastFailure.detail,
        }
      : null,
    key: {
      outcome: key?.outcome ?? 'unknown',
      last_ok_at: key?.last_ok_at ?? null,
      reason: key?.reason ?? null,
      key_path: key?.key_path ?? input.config.keyFile,
    },
    key_proof_age_seconds: ageSeconds(key?.last_ok_at ?? null, input.now),
    key_proof_due: (ageSeconds(key?.last_ok_at ?? null, input.now) ?? 0) > KEY_PROOF_INTERVAL_DAYS * 86400,
    rehearsal: state?.rehearsal ?? null,
    target: { path: target, present: target !== null && input.fileExists(target) },
    heartbeat_path: input.config.heartbeatPath,
    next_due_at: state?.schedule.next_due_at ?? null,
    interval_minutes: HOURLY_INTERVAL_MINUTES,
    settings: {
      file: input.settingsFile,
      target: settings ? settings.target : null,
      // A document that exists and cannot be read is `none`, not `env`: falling back would be the second destination this document exists to prevent.
      source: settings ? 'config.json' : 'none',
      updated_at: settings?.updated_at ?? null,
      updated_by: settings?.updated_by ?? null,
      error: settingsRead.missing ? null : settingsRead.error,
    },
    requests: {
      directory: input.config.recoveryDir,
      pending: listPending(input.config.recoveryDir).length,
      expired: countExpired(input.config.recoveryDir),
      last: lastRequest
        ? { request_id: lastRequest.request_id, operation: lastRequest.operation, state: lastRequest.state, reason: lastRequest.reason, decided_at: lastRequest.decided_at }
        : null,
    },
    retention: input.read.state?.retention ?? null,
  };
  report.exit_code = exitCodeFor(report);
  return report;
};

/**
 * A backup nobody can open is not a backup: a proven-wrong key fails the machine even when the runs are succeeding. An absent stick does not, because
 * it is absent by design - the clinic keeps it in a drawer, not in the machine.
 */
export const exitCodeFor = (report: { verdict: Verdict; key: { outcome: StatusReport['key']['outcome'] } }): 0 | 1 => {
  if (report.verdict !== 'ok') return 1;
  if (report.key.outcome === 'failed') return 1;
  return 0;
};

const minutes = (seconds: number | null): string => {
  if (seconds === null) return 'never';
  if (seconds < 3600) return `${Math.round(seconds / 60)} minutes`;
  return `${Math.round((seconds / 3600) * 10) / 10} hours`;
};

export const formatStatus = (report: StatusReport): string => {
  const lines: string[] = [];
  const state = report.state;

  lines.push(`clinic-recovery: ${report.verdict} — ${report.reasons[0] ?? 'no reason recorded'}`);
  for (const reason of report.reasons.slice(1)) if (reason) lines.push(`  ${reason}`);

  if (report.target.path === null) {
    lines.push('  this installation has no backup disk: it is a demo installation and makes no backups by design');
  } else {
    lines.push(`  backup disk: ${report.target.path} (${report.target.present ? 'there' : 'not there'})`);
  }

  // Where the destination came from, not only what it is: a value in force that nobody chose is the thing this document exists to make visible.
  if (report.settings.error) {
    lines.push(`  backup settings: ${report.settings.file} cannot be read (${report.settings.error}) — no destination is configured until it can be`);
  } else if (report.settings.source === 'none') {
    lines.push(`  backup settings: ${report.settings.file} does not exist yet — the service seeds it from the installation's .env on its first run`);
  } else {
    lines.push(`  backup settings: ${report.settings.file}, updated ${report.settings.updated_at ?? 'never'}${report.settings.updated_by ? ` by ${report.settings.updated_by}` : ''}`);
  }

  if (state?.last_success) {
    // The scope is the run's own record of what it covered. It is never derived from the document count: zero documents is a clinic with none as easily
    // as it is a backup that left them out.
    lines.push(
      `  newest good backup: ${state.last_success.finished_at}, ${minutes(report.last_success_age_seconds)} ago, ${state.last_success.documents} document(s), ${state.last_success.scope}${state.last_success.attempt_id ? ` (attempt ${state.last_success.attempt_id})` : ''}`,
    );
  } else if (report.verdict !== 'not-configured') {
    lines.push('  newest good backup: none recorded on this machine');
  }

  if (report.last_failure) {
    lines.push(`  last failure: ${report.last_failure.finished_at}, ${report.last_failure.reason}`);
    if (report.last_failure.detail) lines.push(`    ${report.last_failure.detail}`);
  }

  if (state?.last_skip) lines.push(`  last tick skipped: ${state.last_skip.reason} at ${state.last_skip.at}`);

  // #212: the date C2 records, and what to do when it has gone stale. A reminder, so it is a sentence here and not a verdict: a key that has not
  // been re-proven for a quarter is a step nobody has done, not evidence that the backups are unreadable.
  const proofDue = report.key_proof_due
    ? ` — that is more than ${KEY_PROOF_INTERVAL_DAYS} days ago: prove it again against the clinic's own disk with check-key.sh and record the new date in the go-live checklist (C2)`
    : '';
  lines.push(
    report.key.last_ok_at
      ? `  key media: last proven to open the backups at ${report.key.last_ok_at}${report.key.outcome === 'failed' ? ` — and it FAILED the last check (${report.key.reason})` : ''}${proofDue}`
      : `  key media: never proven on this machine${report.key.outcome === 'failed' ? ` — the last check failed (${report.key.reason})` : ''} — no date is recorded, so C2 has nothing to point at`,
  );

  if (report.rehearsal) {
    const when = report.rehearsal.finished_at;
    lines.push(
      report.rehearsal.outcome === 'skipped'
        ? `  restore rehearsal: not run (${report.rehearsal.reason ?? 'skipped'}) at ${when}`
        : `  restore rehearsal: ${report.rehearsal.outcome} at ${when}${report.rehearsal.restore_seconds !== null ? `, restored in ${report.rehearsal.restore_seconds}s` : ''}${report.rehearsal.record_path ? ` (${report.rehearsal.record_path})` : ''}${report.rehearsal.detail ? ` — ${report.rehearsal.detail}` : ''}`,
    );
  } else {
    lines.push('  restore rehearsal: never run on this machine');
  }

  if (report.requests.pending > 0 || report.requests.expired > 0 || report.requests.last) {
    const last = report.requests.last;
    lines.push(
      `  requests: ${report.requests.pending} waiting${report.requests.expired > 0 ? `, ${report.requests.expired} expired` : ''}${last ? `; last ${last.operation} ${last.state} at ${last.decided_at}${last.reason ? ` (${last.reason})` : ''}` : ''}`,
    );
  }
  // #960: the same facts the published document carries, in the sentence form an operator reads on the machine. "How far back can we go" is a question
  // about the safety net, so it is answered without opening a JSON file.
  const retention = report.retention;
  if (retention) {
    const removed = retention.removed.length;
    lines.push(
      `  backup disk: keeps ${retention.counts.hourly} hourly and ${retention.counts.daily} daily` +
        (retention.policy.hourly !== retention.counts.hourly || retention.policy.daily !== retention.counts.daily
          ? ` (policy ${retention.policy.hourly}/${retention.policy.daily}, floor ${retention.policy.minCopies})`
          : '') +
        `; ${removed === 0 ? 'nothing was removed' : `${removed} removed`}` +
        (removed > 0 ? `, oldest ${retention.removed[0].taken_at} by ${retention.removed[0].reason}` : '') +
        (retention.size.floorReached ? '; the size cap stopped at the floor, so the disk is still over it' : ''),
    );
  }
  if (report.next_due_at) lines.push(`  next run: ${report.next_due_at}`);
  lines.push(`  heartbeat: ${report.heartbeat_path} (written by this service after every attempt, so its age is this service's age)`);
  return lines.join('\n');
};
