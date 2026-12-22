/**
 * 079 (WP-06 slice 1): the two signature checks, decided apart from the platform that reads them.
 *
 * The manifest's own detached signature is checked **first**, and the installer's Authenticode signature **second**: a manifest that does not match its
 * signature is never read for facts, so an attacker who edits `schema.from` cannot reach the code that decides whether the schema is compatible.
 *
 * What this file is not: it does not call `Get-AuthenticodeSignature`. That is `verify-update.ps1`'s job on Windows, and keeping the platform call out
 * of the decision is what lets every refusal below be a unit test rather than a machine-dependent hope. The PowerShell entry point reads the two
 * facts - the manifest signature's verdict and the installer's signer thumbprint - and passes them here as a `SignatureState`.
 */
import { untrusted, type Refusal } from './refusal';
import { isTrustedThumbprint, type UpdateTrust } from './trust';

export type SignatureState =
  /** The package carries no `manifest.json.sig`, or it cannot be read. */
  | { kind: 'manifest-signature-missing' }
  /** The signature is there and does not verify over the manifest's bytes. */
  | { kind: 'manifest-signature-mismatch' }
  /** The manifest verifies, and the installer carries no Authenticode signature. */
  | { kind: 'installer-unsigned' }
  /** The installer is signed, by a certificate this machine does not accept. */
  | { kind: 'installer-signed-by', thumbprint: string }
  /** The installer's signature is present and does not match the file - it was replaced after signing. */
  | { kind: 'installer-hash-mismatch' }
  /** The installer is signed by a certificate, and the check could not be completed for a reason worth showing. */
  | { kind: 'installer-signature-error', reason: string };

export const evaluateSignature = (state: SignatureState, trust: UpdateTrust): Refusal | null => {
  switch (state.kind) {
    case 'manifest-signature-missing':
      return untrusted("the update package's manifest is not signed, and this machine only applies signed updates");
    case 'manifest-signature-mismatch':
      return untrusted("the update package's manifest does not match its signature");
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
