/**
 * T132 (079 WP-04), slice 3: the activation cites the transfer, and the two promises stay apart.
 *
 * The promotion makes a replacement the clinic's authority. Activation is the step after it: the operator declares the replacement live, and
 * the record has to say **under what authority** - a completed transfer that names this installation. Without that, a machine that was restored
 * from a backup and armed is a copy that promoted itself, and the session epoch it moves proves nothing about which computer is the clinic.
 *
 * Two rules, both pure so the negative cases need no database:
 *
 *  1. **Activation requires evidence, and which evidence is a fact about the data.** The restored data carries `installation_identities`. If
 *     this machine holds the key for that identity, the data came from here: this is a same-host restore, nothing moved, no transfer exists and
 *     no downtime is recorded. If the identity is another machine's, the clinic moved and a completed transfer of that move is required. If the
 *     data carries no identity - a backup taken before identities existed - activation refuses with its own sentence rather than falling through
 *     to either path. A caller that omits `--transfer` on another installation's data is refused, and the refusal says the data belongs to a
 *     different installation and a transfer is needed. The parameter is not optional-and-therefore-unchecked: the flag is optional because the
 *     fact decides, not because the check can be skipped. On the move path the refusal names the state it found - `requested`, `approved` or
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
  /**
   * The computer the clinic came from. On a move the restored data is that computer's, so this is the end of the transfer the data can be
   * checked against: the row was written on this machine, and a promotion here is what made it `completed`.
   */
  fromInstallation: string;
  /** The computer the clinic went to - this one, for a transfer this machine can act on. */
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
export interface ActivationEvidence {
  /** The identifier the restored data carries, or null when it carries none. */
  identity: string | null;
  /**
   * Whether this machine holds the key for that identity: true when the key file on this machine matches the public key the restored row
   * carries, false when it does not, null when no key was offered and the question could not be asked.
   */
  sameHost: boolean | null;
  /** The transfer the caller cited, when it cited one. */
  transfer: ActivationTransfer | null;
  transferId: string | null;
}

export const activationRefusal = ({ identity, sameHost, transfer, transferId }: ActivationEvidence): string | null => {
  if (identity === null || identity.trim() === '') {
    return (
      'the restored data carries no installation identity, so nothing here says which computer the clinic came from and neither path - ' +
      'a restore onto this machine, or a move to it - can be established: restore a backup that carries the identity, or mint one and ' +
      'record a transfer'
    );
  }
  if (sameHost === true) {
    // The machine holds the key for the identity in its own data: the clinic was restored onto the computer it came from. Nothing moved, so
    // there is no transfer to cite and no downtime to record.
    return null;
  }
  if (sameHost === null) {
    return (
      `the restored data belongs to installation ${identity}, and this machine was not given the key that would prove the data is its own, ` +
      'so it cannot tell a restore from a move. Pass the installation key file if this is the computer the clinic came from; otherwise ' +
      'cite the transfer that moved the clinic here'
    );
  }
  if (transfer === null) {
    return (
      `the restored data belongs to installation ${identity}, which is another computer, so this is a move and it needs a transfer record ` +
      'naming this installation: a restore from another machine cannot be activated as though it were a restore of this one'
    );
  }
  // The move before the state. The restored data is the computer the clinic came from, so the transfer has to be the move of *that* computer's
  // clinic. If it is not, the record's state is not the operator's problem yet, and a refusal that led with "not approved" would send them to
  // approve a transfer for a different move. What this does not check is that the transfer's destination is this machine: the restore replaced
  // this machine's identity row with the source's, so the destination is not something the restored data can be compared against. The row is
  // local and its promotion ran here, and the activation runs under this machine's key - that is what makes the destination this machine, and
  // it is stated here rather than implied.
  if (transfer.fromInstallation !== identity) {
    return (
      `transfer ${transfer.id} moves the clinic from ${transfer.fromInstallation}, and the data restored on this computer belongs to ` +
      `${identity}, so this transfer does not describe this move`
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
