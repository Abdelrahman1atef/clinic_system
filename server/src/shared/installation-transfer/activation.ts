/**
 * T132 (079 WP-04), slice 3: the activation cites the transfer, and the two promises stay apart.
 *
 * The promotion makes a replacement the clinic's authority. Activation is the step after it: the operator declares the replacement live, and
 * the record has to say **under what authority** - a completed transfer that names this installation. Without that, a machine that was restored
 * from a backup and armed is a copy that promoted itself, and the session epoch it moves proves nothing about which computer is the clinic.
 *
 * Two rules, both pure so the negative cases need no database:
 *
 *  1. **Activation needs a completed transfer naming this installation.** The refusal names the state it found - `requested`, `approved` or
 *     `abandoned` - because "not completed" leaves an operator with nothing to check, and the three need three different actions.
 *  **Completion is not isolation.** A row that says `completed` records that the clinic changed hands in the database and nothing about
 * whether the old machine stopped writing. So a record with no observed isolation - no fence instant, and no operator attestation - cannot be
 * activated, and the refusal says the isolation evidence is missing rather than that something is wrong with the record. An operator who states
 * that they isolated the old machine is recorded as an **attestation**: a named person, when they said it, and what they did. The downtime
 * figure stays unknown for that record, because nobody observed the moment the old host stopped - an absent figure is honest where one inferred
 * from `completed_at` would look measured and be assumed. Who may attest is OD-33's question, which is open: the code records an attester, and
 * the operator document says the policy of who may be one is not settled.
 *
 *  2. **The two numbers are two promises.** Downtime runs from the fence closing to the replacement serving; backup age is how old the recovery
 *     point was when the transfer started. They are computed and stored separately, and a case asserts their magnitudes rather than that the
 *     fields differ, because two fields written from the same instant pass the weaker assertion.
 *
 * **What this does not do.** It does not check that the old host is stopped - nothing here can, and §19.5 (`master-plan-r3.md:1866`) forbids
 * claiming it. It does not authenticate the operator: the row records a name it cannot verify, which is the decision recorded in
 * `recovery-activate` since 2026-12-17. And it does not prevent a copy of the clinic being activated under a transfer that named it: what it
 * prevents is a copy being activated with no transfer at all.
 */

import type { TransferState } from './installation-transfer';

export interface ActivationTransfer {
  id: string;
  toInstallation: string;
  state: TransferState;
  /** When the promotion took the clinic over. Null on a transfer that was never promoted, and on one completed before the column existed. */
  fenceClosedAt: Date | null;
  /** When an operator attested that they isolated the old host, and who. An attestation is not a fence timestamp. */
  isolationAttestedAt?: Date | null;
  isolationAttestedBy?: string | null;
  /** The age of the recovery point when the transfer started. Recorded with the transfer, never recomputed here. */
  backupAgeSeconds: number | null;
}

/**
 * Why this activation may not proceed, or null. The refusal is a sentence a person at the clinic reads: it names the transfer, the state it
 * found and this installation, and it says what restores the situation rather than only that something is wrong.
 */
export const activationRefusal = (transfer: ActivationTransfer | null, thisInstallation: string | null, transferId: string): string | null => {
  if (thisInstallation === null || thisInstallation.trim() === '') {
    return (
      'this installation has no identity, so nothing says which computer it is and no transfer can be checked against it: ' +
      'mint the installation identity before activating'
    );
  }
  if (transfer === null) {
    return `there is no transfer record ${transferId}, so nothing says the clinic was moved to this computer`;
  }
  // The machine before the state. If this is not the computer the record names, the record's state is not the operator's problem yet, and a
  // refusal that leads with "not approved" would send them to approve a transfer for a different machine.
  if (transfer.toInstallation !== thisInstallation) {
    return (
      `transfer ${transfer.id} moves the clinic to ${transfer.toInstallation}, and this computer is ${thisInstallation}, ` +
      'so this is not the computer that transfer was for'
    );
  }
  if (transfer.state === 'requested') {
    return (
      `transfer ${transfer.id} is still requested: it has been recorded but nobody has approved it, so the clinic has not been moved. ` +
      'Approve the transfer, promote this computer, and activate again'
    );
  }
  if (transfer.state === 'approved') {
    return (
      `transfer ${transfer.id} is approved but this computer has not been promoted under it, so it is not yet the clinic's authority. ` +
      'Run the promotion, then activate'
    );
  }
  if (transfer.state === 'abandoned') {
    return (
      `transfer ${transfer.id} was abandoned, so it moves nothing: the clinic is still on the computer it was on. ` +
      'Record a new transfer for this computer if the clinic is to move to it'
    );
  }
  // Blank is not evidence: an attestation whose person or sentence is empty names nobody and says nothing.
  const attested =
    (transfer.isolationAttestedAt ?? null) !== null && (transfer.isolationAttestedBy ?? '').trim() !== '';
  if (transfer.fenceClosedAt === null && !attested) {
    // Completion is not isolation. A row that says `completed` records that the clinic changed hands in the database; it says nothing about
    // whether the old machine stopped writing. So the refusal is about the missing evidence, not about the record being wrong - and it names
    // the two ways to supply it, because "the record is bad" would leave an operator with nothing to do.
    return (
      `transfer ${transfer.id} records no moment at which the old computer was isolated, so nothing here says the old host stopped writing. ` +
      'If an operator has isolated it, record that attestation and activate again; the downtime figure will stay unknown, because nobody ' +
      'observed the moment it stopped. If nobody has isolated it, isolate it first - this record cannot be activated on the strength of its ' +
      'completion alone'
    );
  }
  return null;
};

/**
 * The downtime, in whole seconds, between the fence closing and the activation.
 *
 * Rounded down and never negative: a clock that moved backwards is a record of nothing, and a negative downtime would be a promise kept
 * before it was made. The case that matters asserts the magnitude - four hours of backup age against a minute of downtime - because a
 * computation that used one instant for both would satisfy "two fields, different values" and fail this.
 */
export const downtimeSeconds = (fenceClosedAt: Date, activatedAt: Date): number =>
  Math.max(0, Math.floor((activatedAt.getTime() - fenceClosedAt.getTime()) / 1000));
