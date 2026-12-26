/**
 * Turning a request into a decision: validate the destination, write the settings document, and answer the request.
 *
 * Everything here runs in the service process, which is the point. The guard is the same `target-guard.sh` a backup run uses, and it runs as the
 * account the service runs as rather than as the account the person clicking happens to be signed in as. A destination that an administrator can write
 * to and the recovery account cannot is not a destination, and finding that out at 3am is the failure this exists to prevent.
 *
 * Two rules from the boundary document live here:
 *
 *   - a rejected destination leaves the previous one in force. The document is written only after the guard has accepted the value;
 *   - every refusal says what failed and what the operator does next. "Rejected" is not an answer, so `next_step` is required on the refusal paths
 *     rather than optional.
 */

import { buildChildEnv, toBashPath, type RecoveryConfig } from './config';
import type { Logger } from './service';
import type { SpawnFn } from './exec';
import { SETTINGS_VERSION, writeSettings, type RecoverySettings } from './settings';
import { REQUEST_VERSION, type RecoveryRequest, type RequestResult } from './requests';

export interface ApplyDeps {
  config: RecoveryConfig;
  settingsFile: string;
  spawn: SpawnFn;
  now: () => Date;
  log: Logger;
}

export interface GuardVerdict {
  ok: boolean;
  reason: string | null;
  detail: string;
  nextStep: string | null;
  /**
   * True when the guard let this destination through *because the installation acknowledged a copy on the data's own disk* rather than because the
   * disk is a different one. The screen needs the difference: one of those copies survives a mistake, and neither survives the disk failing.
   */
  sameDevice: boolean;
}

const lastLine = (text: string): string | null => {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
  return lines.length === 0 ? null : lines[lines.length - 1];
};

/**
 * Did the guard accept this destination as the acknowledged same-disk case? It says so in its own event, which is the only evidence there is: exit 0
 * means "usable", and both a second disk and an accepted same-disk copy answer 0.
 */
const guardAcceptedSameDevice = (stderr: string): boolean =>
  stderr.split(/\r?\n/).some((line) => line.trim().startsWith('{') && line.includes('"backup_target_same_device_accepted"'));

/** The reason out of the guard's own JSON alert, when it wrote one. It says more than the exit code and it is the guard's own words. */
const guardReason = (stderr: string): string | null => {
  for (const line of stderr.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) continue;
    try {
      const parsed = JSON.parse(trimmed) as { reason?: unknown };
      if (typeof parsed.reason === 'string' && parsed.reason !== '') return parsed.reason;
    } catch {
      // Not JSON: the shell's own sentence, used as the detail instead.
    }
  }
  return null;
};

/**
 * The same guard the run uses, on the destination a request proposes.
 *
 * `target-guard.sh` is asked with the data directory as its second argument so the comparison is against the clinic's own data rather than whatever
 * `/uploads` happens to be: the question is whether this disk is the disk the data is on, and only the caller knows where the data is.
 */
export const guardDestination = async (deps: ApplyDeps, target: string): Promise<GuardVerdict> => {
  let targetBash: string;
  let dataBash: string;
  try {
    targetBash = toBashPath(target);
    dataBash = toBashPath(deps.config.uploadsDir);
  } catch (error) {
    return {
      ok: false,
      reason: 'target-not-absolute',
      detail: (error as Error).message,
      nextStep: 'Give a full path, for example D:\\clinic-backup, and set the destination again.',
      sameDevice: false,
    };
  }

  const result = await deps.spawn({
    file: deps.config.bashExe,
    args: [deps.config.targetGuardScript, targetBash, dataBash],
    // A destination change from the app never carries the current folder's setup acknowledgement to the new folder.
    env: target === deps.config.targetWindowsPath
      ? buildChildEnv(deps.config, process.env)
      : { ...buildChildEnv(deps.config, process.env), BACKUP_TARGET_SAME_DEVICE: '0', BACKUP_TARGET_SAME_DEVICE_PATH: '' },
    timeoutMs: deps.config.keyCheckTimeoutMs,
  });

  if (result.code === 0) {
    const sameDevice = guardAcceptedSameDevice(result.stderr);
    return {
      ok: true,
      reason: null,
      detail: sameDevice
        ? 'the guard accepted the destination: it is on the same disk as the clinic\'s data, which this installation acknowledged at setup'
        : 'the guard accepted the destination',
      nextStep: null,
      sameDevice,
    };
  }

  const said = guardReason(result.stderr) ?? lastLine(result.stderr) ?? lastLine(result.stdout) ?? `the guard exited ${result.code}`;
  if (result.code === 2) {
    return {
      ok: false,
      reason: 'target-missing',
      detail: said,
      nextStep: 'Attach the backup disk, or create the folder, then set the destination again.',
      sameDevice: false,
    };
  }
  if (result.code === 3) {
    return {
      ok: false,
      reason: 'target-same-device',
      detail: said,
      nextStep: "Choose a folder on a disk other than the one the clinic's data is on.",
      sameDevice: true,
    };
  }
  return {
    ok: false,
    reason: 'target-unusable',
    detail: said,
    nextStep: 'Check that the folder is reachable from this machine, then set the destination again.',
    sameDevice: false,
  };
};

const result = (request: RecoveryRequest, fields: Partial<RequestResult> & Pick<RequestResult, 'state' | 'decided_at' | 'target'>): RequestResult => ({
  version: REQUEST_VERSION,
  request_id: request.request_id,
  operation: request.operation,
  reason: null,
  detail: null,
  next_step: null,
  attempt_id: null,
  ...fields,
});

/**
 * Apply a destination change, or refuse it and leave the previous one in force.
 *
 * The document is the authority, so this is the only writer of the destination: the product asked, the guard decided, and the service recorded what it
 * applied and who asked for it. Nothing writes `.env`.
 */
export const applyDestinationRequest = async (
  deps: ApplyDeps,
  request: RecoveryRequest,
): Promise<{ result: RequestResult; settings: RecoverySettings | null; config: RecoveryConfig }> => {
  const now = deps.now();
  const target = request.value ?? '';
  const verdict = await guardDestination(deps, target);
  if (!verdict.ok) {
    deps.log('destination_refused', { request_id: request.request_id, target, reason: verdict.reason, detail: verdict.detail });
    return {
      result: result(request, {
        state: 'refused',
        reason: verdict.reason,
        detail: verdict.detail,
        next_step: verdict.nextStep,
        decided_at: now.toISOString(),
        target: deps.config.targetWindowsPath,
      }),
      settings: null,
      config: deps.config,
    };
  }

  const settings: RecoverySettings = {
    version: SETTINGS_VERSION,
    target,
    seeded_from: 'request',
    updated_at: now.toISOString(),
    updated_by: request.requested_by,
    // What the guard said about *this* destination, not what the previous one was: a clinic that moves from the data's disk to a second one stops
    // being warned, and one that moves back is warned again on the screen.
    same_device: verdict.sameDevice,
  };
  writeSettings(deps.settingsFile, settings);
  deps.log('destination_applied', { request_id: request.request_id, target, requested_by: request.requested_by });

  return {
    result: result(request, {
      state: 'applied',
      detail: `the backup destination is now ${target}`,
      decided_at: now.toISOString(),
      target,
    }),
    settings,
    config: { ...deps.config, targetWindowsPath: target, targetBashPath: toBashPath(target) },
  };
};

/**
 * T092: the answer to a `restore`. It names the record the restore wrote rather than the request, because the record is what a clinic keeps: the
 * request id is a correlation, the restore id is the thing that happened to their data.
 */
export const answerRestore = (
  request: RecoveryRequest,
  outcome: { restore_id: string; phase: string; outcome: string | null; reason_code: string | null; detail: string | null; next_step: string | null } | null,
  now: Date,
  target: string | null,
): RequestResult =>
  result(request, {
    state: outcome && outcome.outcome !== 'failed' ? 'applied' : 'refused',
    reason: outcome ? outcome.reason_code : 'not-run',
    detail: outcome ? `restore ${outcome.restore_id} finished ${outcome.phase}${outcome.detail ? `: ${outcome.detail}` : ''}` : 'the service did not run this restore: it was already running one, or it was stopping',
    next_step: outcome ? outcome.next_step : 'Ask for the restore again once the service is idle.',
    decided_at: now.toISOString(),
    attempt_id: null,
    target,
  });

/** The answer to a `backup_now`: which run it produced, and what that run did. The run's own outcome is in status; this says which run it was. */
export const answerBackupNow = (
  request: RecoveryRequest,
  attempt: { attempt_id: string; outcome: string; reason: string | null } | null,
  now: Date,
  target: string | null,
): RequestResult =>
  result(request, {
    state: attempt ? 'applied' : 'refused',
    reason: attempt ? null : 'not-run',
    detail: attempt
      ? `the run it asked for finished ${attempt.outcome}${attempt.reason ? ` (${attempt.reason})` : ''}`
      : 'the service did not run a backup for this request: it was already running one, or it was stopping',
    next_step: attempt ? null : 'Ask for a backup again once the service is idle.',
    decided_at: now.toISOString(),
    attempt_id: attempt?.attempt_id ?? null,
    target,
  });
