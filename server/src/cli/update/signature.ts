/**
 * 079 (WP-06 slice 1): the two signature checks, decided apart from the platform that reads them.
 *
 * The manifest's own detached signature is checked **first**, and the installer's Authenticode signature **second**: a manifest that does not match its
 * signature is never read for facts, so an attacker who edits `schema.from` cannot reach the code that decides whether the schema is compatible.
 *
 * **Both signatures are compared to the same trust file, and neither is trusted because it verified.** A signature that verifies says the bytes were
 * not changed after signing; it says nothing about who signed them. The manifest is where every compatibility fact lives - the version, the schema sets
 * it can start from, the trust epoch - so a manifest that verifies but was signed by somebody else lets an attacker write those facts themselves,
 * around a genuine vendor installer whose thumbprint this machine does trust. That is why the manifest's signer is compared to `update-trust.json`
 * exactly as the installer's is: a package is trusted only if everything it carries is signed by the trusted thumbprint.
 *
 * What this file is not: it does not call `Get-AuthenticodeSignature` or `SignedCms`. That is `verify-update.ps1`'s job on Windows, and keeping the
 * platform call out of the decision is what lets every refusal below be a unit test rather than a machine-dependent hope. The PowerShell entry point
 * reads the facts - the manifest signature's verdict and signer, the installer's signer - and passes them here as a `SignatureState`.
 */
import { untrusted, type Refusal } from './refusal';
import { isTrustedThumbprint, type UpdateTrust } from './trust';

export type SignatureState =
  /** The package carries no `manifest.json.sig`, or it cannot be read. */
  | { kind: 'manifest-signature-missing' }
  /** The signature is there and does not verify over the manifest's bytes. */
  | { kind: 'manifest-signature-mismatch' }
  /**
   * The manifest's signature verifies, and the certificate that made it could not be named. Not "missing" - the manifest *is* signed - and not
   * "signed by somebody": the trust file is a list of thumbprints, and a signature nobody can be named for cannot be compared with it.
   */
  | { kind: 'manifest-signature-unattributed' }
  /** The manifest verifies, and the installer carries no Authenticode signature. */
  | { kind: 'installer-unsigned'; manifestThumbprint: string }
  /** The manifest verifies, and the installer is signed by a certificate. */
  | { kind: 'installer-signed-by'; manifestThumbprint: string; thumbprint: string }
  /** The manifest verifies, and the installer's signature is present and does not match the file - it was replaced after signing. */
  | { kind: 'installer-hash-mismatch'; manifestThumbprint: string }
  /** The manifest verifies, and the installer's check could not be completed for a reason worth showing. */
  | { kind: 'installer-signature-error'; manifestThumbprint: string; reason: string };

/** States where the manifest verified, so its signer is known and has to be trusted before anything else is decided. */
const manifestSigner = (state: SignatureState): string | null =>
  'manifestThumbprint' in state ? state.manifestThumbprint : null;

/**
 * Every state this product knows. The state arrives as JSON written by PowerShell and is cast rather than validated at `cli.ts`, so the two vocabularies
 * can drift - and the moment they do is the moment somebody edits both files in one commit. An unknown kind must refuse: the only other answer is
 * "trusted", in the one decision where that answer must never be a guess.
 */
export const KNOWN_SIGNATURE_STATES: readonly SignatureState['kind'][] = [
  'manifest-signature-missing',
  'manifest-signature-mismatch',
  'manifest-signature-unattributed',
  'installer-unsigned',
  'installer-signed-by',
  'installer-hash-mismatch',
  'installer-signature-error',
];

/**
 * Whether the signature verdict describes *this* package's manifest.
 *
 * The verdict is written by `verify-update.ps1` and read here as JSON, so it is an input from outside this decision, and a verdict with no digest - or
 * with one for different bytes - is not a verdict about this package. Refused rather than assumed: the one thing a replayable "the manifest is signed by
 * the trusted key" must not do is stand in for the package it was not computed over. This is what the digest buys and all it buys: it binds the verdict
 * to the bytes it names. It is not authentication of the verdict itself, which is trusted as an input the way every other platform answer here is.
 */
export const bindSignatureToPackage = (recorded: unknown, manifestSha256: string): Refusal | null => {
  const digest = typeof recorded === 'object' && recorded !== null ? (recorded as { manifestSha256?: unknown }).manifestSha256 : undefined;
  if (typeof digest !== 'string' || !/^[0-9a-f]{64}$/i.test(digest)) {
    return untrusted('the signature verdict does not say which manifest it was computed over, so it cannot be bound to this package');
  }
  if (digest.toLowerCase() !== manifestSha256.toLowerCase()) {
    return untrusted("the signature verdict was computed over a different manifest, so it says nothing about this package's");
  }
  return null;
};

export const evaluateSignature = (state: SignatureState, trust: UpdateTrust): Refusal | null => {
  if (!KNOWN_SIGNATURE_STATES.includes(state.kind)) {
    return untrusted('this machine does not recognise the signature state it was given, so the package cannot be trusted');
  }
  switch (state.kind) {
    case 'manifest-signature-missing':
      return untrusted("the update package's manifest is not signed, and this machine only applies signed updates");
    case 'manifest-signature-mismatch':
      return untrusted("the update package's manifest does not match its signature");
    case 'manifest-signature-unattributed':
      return untrusted("the update package's manifest is signed, but its signature names no certificate this machine can compare with its trust file");
    default:
      break;
  }

  // The manifest verified. Who signed it is a separate question, and it is asked before the installer's, because the manifest is what carries the
  // facts a later slice acts on.
  const signer = manifestSigner(state);
  if (signer === null || !isTrustedThumbprint(signer, trust)) {
    return untrusted("the update package's manifest is signed, but not by a certificate this machine trusts");
  }

  switch (state.kind) {
    case 'installer-unsigned':
      return untrusted('the update package carries no signature, and this machine only applies signed updates');
    case 'installer-hash-mismatch':
      // Get-AuthenticodeSignature's `HashMismatch`: the installer was changed after it was signed.
      return untrusted('the update package carries a signature that does not match its installer, so it was changed after signing');
    case 'installer-signed-by':
      return isTrustedThumbprint(state.thumbprint, trust)
        ? null
        : untrusted('the update package is signed, but not by a certificate this machine trusts');
    case 'installer-signature-error':
      return untrusted(`the update package's signature could not be checked: ${state.reason}`);
    default: {
      // Exhaustiveness: a new state must be given a decision rather than falling through to "accepted".
      const never: never = state;
      return untrusted(`the update package's signature check returned a state this product does not know: ${JSON.stringify(never)}`);
    }
  }
};
