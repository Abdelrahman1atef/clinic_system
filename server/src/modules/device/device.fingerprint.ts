import { X509Certificate } from 'crypto';
import { readFileSync } from 'fs';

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
 * The fingerprint, or null when this machine cannot produce one.
 *
 * Two states, one answer. **Unset** is a hosted installation, which serves no root of its own. **Set and unreadable** is a machine whose gateway has not
 * issued its root yet, or whose file was moved - and that is not a crash: a caller that threw here would answer a pairing request with a stack trace,
 * and the person at the screen would learn nothing. `mintCode` maps null to `errors.pairing_unavailable`, which is a sentence naming the cause: this
 * installation cannot hand a machine a root.
 *
 * The certificate is read on every call rather than cached: a host that rebuilt its authority has a new root, and a cached fingerprint would hand out
 * the old one - the one failure this value exists to prevent.
 */
export const rootFingerprint = (): string | null => {
  const path = localCaRootPath();
  if (!path) return null;
  try {
    return new X509Certificate(readFileSync(path)).fingerprint256;
  } catch {
    return null;
  }
};
