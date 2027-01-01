import { X509Certificate } from 'crypto';
import { readFileSync } from 'fs';

import { logger } from '../../config/logger';

/**
 * 079 WP-04 T132-01 (multi-device): the fingerprint of the root the clinic's own host serves.
 *
 * The joining machine is handed this value at pairing and compares it with the certificate it is served at `<address>/local-ca.crt`. A mismatch
 * fails the join rather than warning, because trust-on-first-use at a name somebody just typed is not trust - the fingerprint is the one thing in
 * the exchange that a hijacked name cannot fake, and it only helps if it is compared.
 *
 * `fingerprint256` is the same value `openssl x509 -fingerprint -sha256` prints, so a person can check it by hand on the host when they want to.
 *
 * The path is the web container's own authority (`deploy/modes/local.caddy` explains why the clinic has one). A hosted installation has no such
 * root, and `LOCAL_CA_ROOT` is unset there: minting a code then fails loudly rather than handing out a fingerprint of nothing.
 */
export const localCaRootPath = (): string | null => process.env.LOCAL_CA_ROOT?.trim() || null;

/**
 * Why the root this machine is supposed to serve cannot be used - **four answers, because they are four different repairs**.
 *
 * This used to be `string | null`, and that one null cost a clinic an afternoon. A host whose API had not been given `LOCAL_CA_ROOT`, a host whose
 * certificate was not on the disk, a host whose API was not *allowed to read* the certificate, and a host whose `LOCAL_CA_ROOT` named something that
 * is not a certificate all answered "this installation has no root of its own to hand a machine" - the sentence a hosted installation gives on
 * purpose. The person reading it checked that the file existed (as an administrator, who can read it), was told to restart the service, and got the
 * same sentence back, because the refusal was an ACL and a restart was never going to change it.
 *
 *   unset    no `LOCAL_CA_ROOT` in the process's environment: a hosted installation, or an installed one whose API started before its settings were
 *            written (`deploy/windows/setup/install-host.ps1` restarts it and proves it). Repair: none, for a hosted clinic; a restart for an installed one.
 *   missing  the path is set and there is no file at it: the gateway has not issued its authority, or the file was moved. Repair: look at the gateway.
 *   denied   the file is there and this process may not open it: an ACL on a Windows installation (`NT SERVICE\clinic-api` was not granted read on the
 *            certificate; `deploy/windows/setup/grant-local-ca.ps1` writes that grant). Repair: the grant. A restart changes nothing.
 *   invalid  the file is there, readable, and is not a certificate. Repair: the gateway's own authority, not a permission.
 *
 * The distinction is carried to the screen as two sentences rather than one (see `device.service.ts`), and to the log as the path and the runtime's
 * own code, so a support call can be answered from a line instead of from a screen nobody can inspect.
 */
export type RootFingerprint =
  | { ok: true; fingerprint: string }
  | { ok: false; reason: 'unset' }
  | { ok: false; reason: 'missing'; path: string }
  | { ok: false; reason: 'denied'; path: string; code: string }
  | { ok: false; reason: 'invalid'; path: string; code: string };

/**
 * The reason behind a failure to read the certificate, from the error the runtime raised. A pure function so a case can drive all three without a
 * Windows ACL: `ENOENT` is a missing file, `EACCES`/`EPERM` is a refusal by the file system (an ACL on Windows), and anything else - a directory
 * handed where a file belongs, a file that is not PEM - is a file that cannot be used as a certificate.
 */
export const classifyRootError = (error: unknown): 'missing' | 'denied' | 'invalid' => {
  const code = (error as NodeJS.ErrnoException)?.code;
  if (code === 'ENOENT') return 'missing';
  if (code === 'EACCES' || code === 'EPERM') return 'denied';
  return 'invalid';
};

/**
 * The fingerprint, or which of the four failures it is.
 *
 * The certificate is read on every call rather than cached: a host that rebuilt its authority has a new root, and a cached fingerprint would hand out
 * the old one - the one failure this value exists to prevent.
 */
export const rootFingerprint = (): RootFingerprint => {
  const path = localCaRootPath();
  if (!path) return { ok: false, reason: 'unset' };
  try {
    return { ok: true, fingerprint: new X509Certificate(readFileSync(path)).fingerprint256 };
  } catch (error) {
    // Never thrown out of here: a caller that threw would answer a pairing request with a stack trace, and the person at the screen would learn
    // nothing. The reason and the runtime's code are kept, and written to the log - the screen names the repair, and the log names the fact.
    const reason = classifyRootError(error);
    const code = String((error as NodeJS.ErrnoException)?.code ?? (error instanceof Error ? error.message : 'unreadable'));
    logger.warn('the clinic root certificate cannot be used for pairing', { path, reason, code });
    if (reason === 'missing') return { ok: false, reason, path };
    return { ok: false, reason, path, code };
  }
};
