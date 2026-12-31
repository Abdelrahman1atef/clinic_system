import { createPublicKey } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { keyStateFor, type IdentityKeyState } from '../installation-transfer/activation';
import { probeKeyFile, type KeyFileProbe } from './identity-key';

/**
 * The key state for the file this machine was pointed at, read from the disk rather than from a boolean that found it.
 *
 * Two things reach here with a path: the resolver in `identity-key.ts`, which chose a candidate, and an operator's
 * `--identity-key`, which stated one. Both need the same three answers from the disk, and neither may collapse "there and refused" into "not there":
 * `existsSync` does exactly that for a key inside a directory this process may not traverse, which is the state a Windows clinic reaches when the
 * grant does not name the account running the restore (#1138's proof, 2026-12-30). Exported so the site is tested against a real file without a
 * database, which is what the rest of `activate` needs.
 */
export const keyStateOnDisk = (input: {
  hasIdentity: boolean;
  keyFile: string | undefined;
  identityPublicKey: string;
  /** `probeKeyFile` in production; injected so the refusal classification can be read where the test user is refused nothing. */
  probe?: (candidate: string) => KeyFileProbe;
  /** Injected for the same reason: the content branch is about a file that was read and is not a key. */
  readPublicKey?: (keyFile: string) => string;
}): { state: IdentityKeyState; keyError?: string; keyProblem?: 'permission' | 'content' } =>
  keyStateFor({
    hasIdentity: input.hasIdentity,
    keyFile: input.keyFile,
    probe: input.probe ?? probeKeyFile,
    readPublicKey: input.readPublicKey ?? ((path) => createPublicKey(readFileSync(path, 'utf8')).export({ type: 'spki', format: 'pem' }).toString()),
    identityPublicKey: input.identityPublicKey,
  });

export type { IdentityKeyState };
