/**
 * T132 (079 WP-04): the record of a clinic moving to a new host, and the two rules that make it worth having.
 *
 * The shape settled today: **a workstation only talks to the machine that holds the clinic's current host certificate**, so a returning old host
 * has no one to write for. The workstation's refusal is the pairing path's, not ours; this module is the record of which certificate is current
 * and the approval gate in front of a promotion.
 *
 * Two rules, both pure so the negative cases are tested without a database - the shape `installation-state.rules.ts` uses for the recovery
 * freeze:
 *
 *  1. **A promotion needs an approved record.** Without one, a replacement that happens to hold a certificate is a machine that promoted itself.
 *  2. **The record cannot be written by the host it demotes.** Not a policy check on a role - a policy check is a thing a demoted host can be
 *     argued past - but the shape of the write: the demoted host holds the previous thumbprint, and the write requires the current one, so the
 *     only machine that can write the record is the machine the record names. The table is owner-only as well (`db-roles.ts`), and the case in
 *     `server/tests/transfer/installation-transfer.test.ts` asserts that entry rather than assuming it.
 *
 * **What this does not do, and must not be read as doing.** It does not prove an unreachable old host is fenced, and it does not stop one from
 * writing to itself. It proves the record is coherent. A computer that comes back with its own workstations, all matching old state with no
 * trusted evidence independent of them, is a case the operator's procedure covers and the code cannot; §19.5 (`master-plan-r3.md:1866`) says an
 * immediate remote fence must not be claimed where the previous host cannot be contacted.
 *
 * **The certificate rather than a counter.** §19.6 (`master-plan-r3.md:1873`) asks for "a trusted revision floor independent of restored
 * snapshots". A certificate is machine state, so restoring an older backup cannot roll it back, and the thumbprint a workstation pins through
 * the pairing exchange it already has is that floor.
 */

export type TransferState = 'requested' | 'approved' | 'completed' | 'abandoned';

export interface TransferRecord {
  id: string;
  /** The installation that is being demoted. */
  fromInstallation: string;
  /** The installation that becomes the clinic's authority. */
  toInstallation: string;
  /** The thumbprint that is current after this transfer. The only value that authorises a write of this record. */
  certificateThumbprint: string;
  /** History only. Kept so the record can name the machine it demoted; never an authorisation. */
  previousThumbprint: string | null;
  /** The recovery point the transfer starts from, and how old it was when the transfer started. Two numbers, never merged. */
  recoveryPoint: string | null;
  backupAgeSeconds: number | null;
  state: TransferState;
  /** The owner's commercial conditions. Null means none have been agreed, which is not the same as "no fee". */
  terms: Record<string, unknown> | null;
}

const normalise = (thumbprint: string | null | undefined): string => (thumbprint ?? '').trim().toUpperCase();

/**
 * Why a promotion may not proceed, or null. The refusal is a sentence, not a code: it is read by whoever is holding the machine at the time.
 */
export const promotionRefusal = (record: TransferRecord | null, presentedThumbprint: string): string | null => {
  if (record === null) {
    return 'this promotion has no approved transfer record, so nothing here says the clinic was moved to this computer';
  }
  if (record.state !== 'approved') {
    return (
      `the transfer record is ${record.state}, and only an approved transfer may be promoted: ` +
      'a requested move has not been approved, a completed one has already been promoted, and an abandoned one was called off'
    );
  }
  const presented = normalise(presentedThumbprint);
  if (presented === '') {
    return 'this promotion presented no certificate, so there is nothing to compare with the transfer record';
  }
  if (presented !== normalise(record.certificateThumbprint)) {
    return (
      'the certificate this computer presents is not the one the transfer record names, so this computer is not the one the clinic was ' +
      'moved to'
    );
  }
  return null;
};

/**
 * Whether this machine may write the record. True only for the certificate the record names: the demoted host holds the previous thumbprint and
 * is refused, and a machine that is neither is refused as well.
 */
export const canWriteRecord = (record: TransferRecord, presentedThumbprint: string): boolean => {
  const presented = normalise(presentedThumbprint);
  if (presented === '') return false;
  return presented === normalise(record.certificateThumbprint);
};
