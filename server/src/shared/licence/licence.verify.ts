import { createPublicKey, sign, verify } from 'crypto';

import {
  canonicalPayload,
  payloadProblem,
  publicKeyFingerprint,
  type LicenceEnvelope,
  type LicencePayload,
} from './licence.rules';

/**
 * Reading a licence file, and proving it before anything believes it.
 *
 * Ed25519, the same algorithm and the same shape as the installation identity (`installation-identity.rules.ts`): the vendor signs the canonical
 * payload with a key that never leaves the vendor, and every installation verifies with a public key compiled into the build. That is the whole
 * reason the format is a signature over a canonical string rather than a JSON Web Token: verification has to work with no internet, no clock service
 * and no key server, and a clinic that has been offline for a month must still be able to tell a licence we issued from one somebody edited.
 *
 * `parse` and `prove` are separate so the two failures are distinguishable: a file that is not a licence at all (an HTML error page saved as
 * `licence.json`, a half-copied download) and a file that is one but was changed or was never ours. The screen and the audit log say different
 * things about them, and the state machine treats both as `tampered`.
 */

export type EnvelopeRead = { envelope: LicenceEnvelope } | { refusal: string };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The envelope out of a file's text.
 *
 * Both fields are strings and nothing else is required: an envelope with extra fields is read (a later version may add a transport field) and an
 * envelope with a field of the wrong type is refused here rather than deeper, where the refusal would be a crash instead of a sentence.
 */
export const readEnvelope = (text: string): EnvelopeRead => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { refusal: 'the licence file is not JSON. It may have been saved from a browser rather than downloaded as a file.' };
  }
  if (!isRecord(parsed)) return { refusal: 'the licence file is not a licence: it holds no object.' };
  const { payload, signature } = parsed;
  if (typeof payload !== 'string' || typeof signature !== 'string') {
    return { refusal: 'the licence file has no payload or no signature.' };
  }
  if (payload.trim() === '' || signature.trim() === '') return { refusal: 'the licence file has an empty payload or an empty signature.' };
  return { envelope: { payload, signature } };
};

/** What proving a licence answered, whether or not it held. */
export type Proven = { verified: true; payload: LicencePayload } | { verified: false; payload: LicencePayload | null; refusal: string };

/**
 * Proves the envelope against the vendor's public key.
 *
 * A payload that parses but does not verify is returned as `payload: null` on purpose: nothing downstream may read a field of a licence that has
 * not been proven, and the state machine is handed `verified: false` instead. The refusal is a sentence a person can act on, not a code.
 */
export const prove = (envelope: LicenceEnvelope, vendorPublicKeyPem: string): Proven => {
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(envelope.payload, 'base64').toString('utf8'));
  } catch {
    return { verified: false, payload: null, refusal: 'the licence payload is not readable text.' };
  }
  const problem = payloadProblem(payload);
  if (problem !== null) return { verified: false, payload: null, refusal: problem };

  let held = false;
  try {
    held = verify(
      null,
      Buffer.from(canonicalPayload(payload), 'utf8'),
      createPublicKey(vendorPublicKeyPem),
      Buffer.from(envelope.signature, 'base64'),
    );
  } catch {
    // A malformed key or signature is a refusal rather than a crash: this runs at start-up, and a build with a broken vendor key must still start
    // a clinic - with the three gates closed and a sentence saying so.
    held = false;
  }
  if (!held) {
    return { verified: false, payload: null, refusal: 'the licence signature does not match its contents. The file was edited, or it was not issued by us.' };
  }
  return { verified: true, payload: payload as LicencePayload };
};

/** The file text, read and proven in one step, for callers that have nothing to say about the two failures apart. */
export const readAndProve = (text: string, vendorPublicKeyPem: string): Proven => {
  const read = readEnvelope(text);
  if ('refusal' in read) return { verified: false, payload: null, refusal: read.refusal };
  return prove(read.envelope, vendorPublicKeyPem);
};

/**
 * The vendor's side of the same format, in the product's own code so the two cannot drift.
 *
 * This is not called by a clinic's installation: the issuing tool is a command run by us. It lives here, and is tested here, because a signature
 * format that only the issuer's separate tool knows is a format nothing proves.
 */
export const issue = (payload: LicencePayload, vendorPrivateKeyPem: string): LicenceEnvelope => ({
  payload: Buffer.from(canonicalPayload(payload), 'utf8').toString('base64'),
  signature: sign(null, Buffer.from(canonicalPayload(payload), 'utf8'), vendorPrivateKeyPem).toString('base64'),
});

/** Re-exported so a caller that holds a licence and an identity can compare them without reaching into two modules. */
export { publicKeyFingerprint };
