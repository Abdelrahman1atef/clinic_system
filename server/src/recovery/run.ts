/**
 * 079 (WP-06): one backup tick - run `backup.sh`, and say what it did.
 *
 * The classification is deliberately dull: the shell already decides whether a run worked and why it did not, and it says so in a JSON alert line
 * (`{"event":"backup_failed","reason":"backup-target"}`). This module carries that reason through to the state file and the heartbeat instead of
 * inventing a second vocabulary, because two vocabularies for one failure is how the screen and the log end up disagreeing.
 *
 * One rule is not dull on purpose: **an exit 0 without the shell's own ok line is not a success.** `backup.sh` prints `backup: ok <ts>` only after
 * the upload, the retention and the documents mirror have all happened, so a zero exit without it is a run something cut short - and reporting it
 * as a good backup is the false green the whole service exists to prevent.
 */

import { spawnChild, type ChildResult, type SpawnFn } from './exec';
import type { Attempt, AttemptOutcome, AttemptScope } from './state';

export interface Classification {
  outcome: AttemptOutcome;
  reason: string | null;
  detail: string | null;
  documents: number;
  scope: AttemptScope;
}

interface Alert {
  event?: string;
  reason?: string;
  detail?: string;
  files?: string[];
  count?: number;
  scope?: string;
}

const alertsIn = (text: string): Alert[] => {
  const found: Alert[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) continue;
    try {
      const parsed = JSON.parse(trimmed) as Alert;
      if (parsed && typeof parsed === 'object' && typeof parsed.event === 'string') found.push(parsed);
    } catch {
      // A line that is not JSON is the shell's own message, and it is still evidence: it is used as the detail below.
    }
  }
  return found;
};

const lastLine = (text: string): string | null => {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
  return lines.length === 0 ? null : lines[lines.length - 1];
};

/**
 * What the run said it covered, from the one line the shell writes for it.
 *
 * Absent is `unknown` and stays `unknown`. The alternative - reading zero documents as "database only" - would turn a clinic with no uploads into a
 * backup that excluded them, and reading a success as "database and documents" would claim coverage nobody measured. A run that failed keeps the scope
 * it was started with: the row `backup.sh` writes says the same, the outcome says it was not reached, and `documents` says how far it got (#887).
 */
const scopeIn = (text: string): AttemptScope => {
  for (const alert of alertsIn(text)) {
    if (alert.event !== 'backup_scope') continue;
    if (alert.scope === 'database_only' || alert.scope === 'database_and_documents') return alert.scope;
  }
  return 'unknown';
};

export const classifyBackupResult = (result: Pick<ChildResult, 'code' | 'timedOut' | 'stdout' | 'stderr'>): Classification => {
  const scope = scopeIn(`${result.stdout}\n${result.stderr}`);

  if (result.code === null && !result.timedOut) {
    // The child was terminated rather than finishing: the service was stopped while it ran. That is not a failed backup - nothing said the backup was
    // wrong - and it is not a success either, so it gets its own outcome and the next run is the one that reports.
    return { outcome: 'stopped-by-service', reason: 'stopped-by-service', detail: 'the service was stopped while the run was going', documents: 0, scope };
  }

  if (result.timedOut) {
    // Both streams. The line that explains a hang is usually the one that is not on stdout - `psql` asks for a password on stderr, and a timeout that
    // reported only stdout's last line described a forty-five-minute silence as the last thing the run said before it stopped saying anything.
    const said = [lastLine(result.stdout), lastLine(result.stderr)].filter((line): line is string => line !== null);
    return {
      outcome: 'timed-out',
      reason: 'timeout',
      detail: `the run did not finish within its bound and was stopped${said.length === 0 ? '' : `; last line: ${said.join(' | last line: ')}`}`,
      documents: 0,
      scope,
    };
  }

  const documentsMatch = /backup: (\d+) documents encrypted/.exec(result.stdout);
  const documents = documentsMatch ? Number(documentsMatch[1]) : 0;

  if (result.code === 0) {
    if (!/backup: ok /.test(result.stdout)) {
      return {
        outcome: 'failed',
        reason: 'no-ok-line',
        detail: `the run exited 0 without the shell's ok line; last line: ${lastLine(result.stdout) ?? 'none'}`,
        documents,
        scope,
      };
    }
    return { outcome: 'success', reason: null, detail: null, documents, scope };
  }

  const alerts = alertsIn(result.stderr).concat(alertsIn(result.stdout));
  const failure = [...alerts].reverse().find((alert) => alert.event === 'backup_failed');
  if (failure) {
    const files = failure.files && failure.files.length > 0 ? ` (${failure.files.slice(0, 5).join(', ')}${failure.count && failure.count > 5 ? `, +${failure.count - 5} more` : ''})` : '';
    const targetMissing = alerts.find((alert) => alert.event === 'backup_target_missing');
    const detail = failure.detail ?? (targetMissing?.reason ? targetMissing.reason : null) ?? `${failure.reason ?? 'the run failed'}${files}`;
    return { outcome: 'failed', reason: failure.reason ?? `exit-${result.code}`, detail, documents, scope };
  }

  const targetMissing = alerts.find((alert) => alert.event === 'backup_target_missing');
  if (targetMissing) {
    // `target-guard.sh` writes this one before `backup.sh` can name the failure; it means the same thing to an operator.
    return { outcome: 'failed', reason: 'backup-target', detail: targetMissing.reason ?? 'the backup target is not there', documents, scope };
  }

  return {
    outcome: 'failed',
    reason: `exit-${result.code}`,
    detail: lastLine(result.stderr) ?? lastLine(result.stdout) ?? 'the run gave no output',
    documents,
    scope,
  };
};

export interface RunBackupInput {
  bash: string;
  script: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
  now: () => Date;
  startedAt: Date;
  daily: boolean;
  /** Minted by the service before the run starts, and carried into the run row and the manifest by the shell. */
  attemptId: string;
  /** The destination this run is about to write to, recorded with the attempt so a later settings change cannot rewrite history. */
  target: string | null;
}

export const runBackup = async (input: RunBackupInput, spawn: SpawnFn = spawnChild): Promise<Attempt> => {
  const result = await spawn({
    file: input.bash,
    args: [input.script, ...input.args],
    // The identity travels in the environment rather than in an argument, so it reaches the shell, the row it writes and the manifest without a
    // quoting rule in between. `backup.sh` writes it back out in the scope line and into `backup_runs`.
    env: { ...input.env, RECOVERY_ATTEMPT_ID: input.attemptId },
    timeoutMs: input.timeoutMs,
  });
  const classification = classifyBackupResult(result);
  const finishedAt = input.now();
  return {
    attempt_id: input.attemptId,
    scope: classification.scope,
    target: input.target,
    started_at: input.startedAt.toISOString(),
    finished_at: finishedAt.toISOString(),
    outcome: classification.outcome,
    reason: classification.reason,
    detail: classification.detail,
    documents: classification.documents,
    exit_code: result.code,
    daily: input.daily,
    duration_seconds: Math.max(0, Math.round((finishedAt.getTime() - input.startedAt.getTime()) / 1000)),
  };
};
