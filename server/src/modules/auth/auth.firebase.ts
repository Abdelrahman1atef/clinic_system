import jwt from 'jsonwebtoken';
import { AppError } from '../../shared/errors';
import { timedCall } from '../../shared/log/outbound';

/**
 * #702: Google sign-in through Firebase Auth on the hosted clinic sign-in path — the verification half.
 *
 * The browser signs the person in with Google through the Firebase client SDK (`client/src/auth/firebase.ts`) and is handed a **Firebase ID
 * token**: an RS256 JWT that Firebase signs and that states, among other things, which project issued it (`aud`), who issued it (`iss`), the
 * account's e-mail and whether Google verified that e-mail. This module answers one question about such a token — is it genuinely Firebase's,
 * for this project, and who does it say the person is — and nothing else: what to do with that answer is `auth.service.loginWithGoogle`'s.
 *
 * **How it is verified.** Against the certificates Google publishes for `securetoken@system.gserviceaccount.com` — the same keys Firebase
 * itself signs with — never against a shared secret and never by decoding the token and believing it. The set is fetched once and kept for as
 * long as Google's own `Cache-Control` allows; a token naming a key id that is not in the kept set refreshes it once, which is what a key
 * rotation looks like from here. No service-account key is involved: the project id is the only configuration, and it is the audience the
 * token must carry, so a token minted for any other Firebase project is refused.
 *
 * `setCertificateSource` is the seam the tests use. Everything below — the signature, the algorithm, the audience, the issuer, the expiry and
 * the claims this sign-in depends on — runs against a key pair a test generates, with no Firebase project and no network.
 */

/** Where Google publishes the certificates a Firebase ID token is signed with: a JSON object of key id → PEM certificate. */
export const CERTIFICATE_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

/** The certificate set as Google serves it, and how long it may be kept (its own `Cache-Control: max-age`). */
export interface CertificateSet {
  /** Key id (the token header's `kid`) → the PEM certificate that key id signs with. */
  certificates: Record<string, string>;
  maxAgeSeconds: number;
}

/** Where a certificate set comes from. Replaced in a test; never sees a token. */
export type CertificateSource = () => Promise<CertificateSet>;

/** Who the token says the person is. Nothing here is trusted until `verifyIdToken` has checked the signature and the claims. */
export interface FirebaseIdentity {
  /** Firebase's user id (`sub`) — recorded on the log line only; an account is matched by e-mail, never by this. */
  uid: string;
  /** The address Google verified for the account, lower-cased (identities are stored lower-case, §6 rule 26). */
  email: string;
}

/** One answer for every refusal that is about the token itself, so the reply says nothing about which check failed. */
const refused = () => new AppError(401, 'errors.google_token_invalid', { code: 'google_token_invalid' });

/** The certificate endpoint's answer: a JSON object of key id → PEM certificate, plus the cache lifetime it asks for. */
export const fetchCertificates = async (): Promise<CertificateSet> =>
  timedCall('google_identity', 'certificates', async () => {
    const response = await fetch(CERTIFICATE_URL, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(5_000) });
    if (!response.ok) throw new Error(`Firebase certificates answered ${response.status}`);
    const certificates = (await response.json()) as Record<string, string>;
    const maxAge = Number(/max-age=(\d+)/.exec(response.headers.get('cache-control') ?? '')?.[1] ?? 0);
    // Google's own lifetime when it names one; five minutes otherwise, which is short enough to pick up a rotation quickly and long enough
    // that a busy sign-in screen does not call out on every attempt.
    return { certificates, maxAgeSeconds: Number.isFinite(maxAge) && maxAge > 0 ? maxAge : 300 };
  });

let source: CertificateSource = fetchCertificates;
let kept: { set: CertificateSet; at: number } | null = null;

/** The seam: a test hands in its own source, and `null` restores Google's. Clears whatever was kept. */
export const setCertificateSource = (next: CertificateSource | null): void => {
  source = next ?? fetchCertificates;
  kept = null;
};

const certificates = async (force = false): Promise<CertificateSet> => {
  if (!force && kept && Date.now() - kept.at < kept.set.maxAgeSeconds * 1000) return kept.set;
  const set = await source();
  kept = { set, at: Date.now() };
  return set;
};

interface Claims {
  sub?: unknown;
  email?: unknown;
  email_verified?: unknown;
}

/**
 * Verifies `idToken` for `projectId` and returns who it says the person is, or throws.
 *
 * Beyond the signature (`jsonwebtoken` checks it, the algorithm pinned to RS256, the expiry and the not-before), the claims checked are the
 * ones this sign-in depends on: the token is Firebase's for THIS project (`iss`, `aud`), it names a Firebase user (`sub`), and it carries an
 * e-mail **Google has verified** (`email` with `email_verified: true`). An unverified address is refused rather than matched: the account it
 * would open belongs to whoever owns that address, and an unverified claim only proves who typed it.
 */
export const verifyIdToken = async (idToken: string, projectId: string): Promise<FirebaseIdentity> => {
  const decoded = jwt.decode(idToken, { complete: true }) as { header?: { alg?: unknown; kid?: unknown } } | null;
  const header = decoded?.header;
  if (!header || header.alg !== 'RS256' || typeof header.kid !== 'string' || header.kid === '') throw refused();
  const kid = header.kid;

  let pem = (await certificates()).certificates[kid];
  // A key id the kept set does not know is a rotation: ask once more before refusing.
  if (!pem) pem = (await certificates(true)).certificates[kid];
  if (!pem) throw refused();

  let claims: Claims;
  try {
    claims = jwt.verify(idToken, pem, {
      algorithms: ['RS256'],
      audience: projectId,
      issuer: `https://securetoken.google.com/${projectId}`,
    }) as Claims;
  } catch {
    throw refused();
  }

  const sub = claims.sub;
  const email = claims.email;
  if (typeof sub !== 'string' || sub === '') throw refused();
  if (typeof email !== 'string' || email.trim() === '') throw refused();
  if (claims.email_verified !== true) throw new AppError(401, 'errors.google_email_unverified', { code: 'google_email_unverified' });
  return { uid: sub, email: email.trim().toLowerCase() };
};
