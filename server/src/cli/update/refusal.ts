/**
 * 079 (WP-06 slice 1): what the update gate says when it says no.
 *
 * Two codes, and the boundary between them is the whole reason there are two:
 *
 * - **4 — the package cannot be trusted.** Its own authenticity or integrity is wrong: no signature, a signer this machine does not trust, a manifest
 *   that does not match its signature, an installer that does not match its digest, a signature under an older trust epoch. On any machine, that is a
 *   package nobody should install.
 * - **3 — the package is trustworthy and this installation cannot take it.** No certificate configured to verify against, a different product or
 *   version, a schema the package cannot start from, a schema matching no version, not enough space. The same package, on a prepared machine, would
 *   be accepted.
 *
 * A caller that reads only "non-zero" treats a hostile package as a setup problem, and a support person told "not ready" for a forged package sends the
 * clinic to look at their disk space. The codes are the contract; the sentences are what a person pastes into a message.
 */
export type RefusalCode = 3 | 4;

export interface Refusal {
  readonly code: RefusalCode;
  readonly message: string;
}

/** The package's own authenticity or integrity is wrong. */
export const untrusted = (message: string): Refusal => ({ code: 4, message });

/** The package is fine; this installation is not in a state to take it. */
export const notReady = (message: string): Refusal => ({ code: 3, message });

export const isRefusal = (value: unknown): value is Refusal =>
  typeof value === 'object' && value !== null && ((value as Refusal).code === 3 || (value as Refusal).code === 4);
