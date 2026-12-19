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
import { HOURLY_INTERVAL_MINUTES } from './schedule';
import { verdictOf, type Rehearsal, type RecoveryState, type StateRead, type Verdict } from './state';

export interface StatusInput {
  config: RecoveryConfig;
  now: Date;
  read: StateRead;
  fileExists: (file: string) => boolean;
}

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
  rehearsal: Rehearsal | null;
  target: { path: string | null; present: boolean };
  heartbeat_path: string;
  next_due_at: string | null;
  interval_minutes: number;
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
    rehearsal: state?.rehearsal ?? null,
    target: { path: target, present: target !== null && input.fileExists(target) },
    heartbeat_path: input.config.heartbeatPath,
    next_due_at: state?.schedule.next_due_at ?? null,
    interval_minutes: HOURLY_INTERVAL_MINUTES,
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

  if (state?.last_success) {
    lines.push(`  newest good backup: ${state.last_success.finished_at}, ${minutes(report.last_success_age_seconds)} ago, ${state.last_success.documents} document(s)`);
  } else if (report.verdict !== 'not-configured') {
    lines.push('  newest good backup: none recorded on this machine');
  }

  if (report.last_failure) {
    lines.push(`  last failure: ${report.last_failure.finished_at}, ${report.last_failure.reason}`);
    if (report.last_failure.detail) lines.push(`    ${report.last_failure.detail}`);
  }

  if (state?.last_skip) lines.push(`  last tick skipped: ${state.last_skip.reason} at ${state.last_skip.at}`);

  lines.push(
    report.key.last_ok_at
      ? `  key media: last proven to open the backups at ${report.key.last_ok_at}${report.key.outcome === 'failed' ? ` — and it FAILED the last check (${report.key.reason})` : ''}`
      : `  key media: never proven on this machine${report.key.outcome === 'failed' ? ` — the last check failed (${report.key.reason})` : ''}`,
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

  if (report.next_due_at) lines.push(`  next run: ${report.next_due_at}`);
  lines.push(`  heartbeat: ${report.heartbeat_path} (written by this service after every attempt, so its age is this service's age)`);
  return lines.join('\n');
};
