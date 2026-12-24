/**
 * Who the service is actually running as.
 *
 * The service definition names an account; that is a statement about what was configured, not about the process. Windows will start a service as its
 * account and the account can be changed underneath it, a wrapper can re-exec, and a proof that reads the configuration instead of the process reports
 * the intent rather than the fact. So the process asks itself, once, at startup, and records the answer where the proof and the screen can read it.
 *
 * Best effort on purpose: an installation whose `whoami` cannot be run still backs up, and a null account is a missing fact rather than a failure.
 */

import type { SpawnFn } from './exec';

export const readProcessAccount = async (spawn: SpawnFn): Promise<string | null> => {
  try {
    const result = await spawn({
      file: process.platform === 'win32' ? 'whoami.exe' : 'whoami',
      args: [],
      env: process.env,
      timeoutMs: 5000,
    });
    if (result.code !== 0) return null;
    const line = result.stdout
      .split(/\r?\n/)
      .map((entry) => entry.trim())
      .find((entry) => entry !== '');
    return line ?? null;
  } catch {
    return null;
  }
};
