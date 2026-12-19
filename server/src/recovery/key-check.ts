/**
 * 079 (WP-06): proving the clinic's key opens the backups, from the service that writes them.
 *
 * The private key is not on this machine by design (`docs/operations/local-backup-keys.md`), so the normal answer is "the stick is not here" - and
 * that is a state, not a failure. What the service can do is run the proof whenever the media happens to be plugged in, and keep the date: the
 * go-live checklist asks when the key was last proven to open the newest dump, and a clinic that has never plugged the stick in has never answered
 * the question that matters on the worst day.
 *
 * The proof itself is `check-key.sh`, unchanged. It decrypts the newest dump's first block, its manifest and one document, and it refuses with a
 * reason (`key-wrong`, `target-empty`, `files-unencrypted`) that an operator can act on - so this file carries its answer through rather than
 * reimplementing the check.
 */

import type { ChildResult, SpawnFn } from './exec';
import type { KeyCheck } from './state';

/** The refusals `check-key.sh` documents, most specific first. Its own words are the evidence, so they are what is matched. */
const REFUSALS = [
  'key-missing',
  'target-empty',
  'target-unreadable',
  'key-wrong',
  'decrypt-failed',
  'not-a-dump',
  'manifest-missing',
  'manifest-unreadable',
  'files-unencrypted',
];

export interface KeyCheckResult {
  outcome: 'ok' | 'failed';
  reason: string | null;
  detail: string | null;
}

export const classifyKeyCheck = (result: Pick<ChildResult, 'code' | 'timedOut' | 'stdout' | 'stderr'>): KeyCheckResult => {
  if (result.timedOut) return { outcome: 'failed', reason: 'timeout', detail: 'check-key.sh did not finish within its bound' };
  if (result.code === 0) return { outcome: 'ok', reason: null, detail: null };

  const text = `${result.stderr}\n${result.stdout}`;
  const reason = REFUSALS.find((code) => text.includes(code)) ?? null;
  const line =
    text
      .split(/\r?\n/)
      .map((entry) => entry.trim())
      .find((entry) => entry !== '' && (reason === null || entry.includes(reason))) ?? null;
  return { outcome: 'failed', reason: reason ?? `exit-${result.code}`, detail: line };
};

export interface RunKeyCheckInput {
  bash: string;
  script: string;
  keyPath: string;
  target: string;
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
  now: () => Date;
  previous: KeyCheck | null;
}

export const runKeyCheck = async (input: RunKeyCheckInput, spawn: SpawnFn): Promise<KeyCheck> => {
  const result = await spawn({ file: input.bash, args: [input.script, input.keyPath, input.target], env: input.env, timeoutMs: input.timeoutMs });
  const classified = classifyKeyCheck(result);
  const checkedAt = input.now().toISOString();
  return {
    checked_at: checkedAt,
    outcome: classified.outcome,
    reason: classified.reason,
    detail: classified.detail,
    key_path: input.keyPath,
    // A failed or absent check never clears the date it last answered OK: putting the stick away is not evidence that the key stopped working.
    last_ok_at: classified.outcome === 'ok' ? checkedAt : (input.previous?.last_ok_at ?? null),
  };
};

/** The record for a tick on which the media is not in the machine. */
export const absentKeyCheck = (now: Date, keyFile: string | null, previous: KeyCheck | null): KeyCheck => ({
  checked_at: now.toISOString(),
  outcome: 'absent',
  reason: 'key-absent',
  detail: keyFile === null ? 'this installation names no key media (RECOVERY_KEY_FILE is empty)' : `no readable key at ${keyFile}`,
  key_path: keyFile,
  last_ok_at: previous?.last_ok_at ?? null,
});
