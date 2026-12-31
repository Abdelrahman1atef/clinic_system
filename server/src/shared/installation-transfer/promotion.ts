/**
 * T132 (079 WP-04): the promotion - the one transaction that makes a replacement the clinic's authority.
 *
 * The rule module beside this one (`installation-transfer.ts`) says what a promotion may not do. This is the doing, and it is one transaction
 * because the facts it writes are only true together:
 *
 *  1. the transfer record becomes `completed`, with the moment and the thumbprint of the machine it demoted;
 *  2. the certificate the record names becomes the current one for the replacement, and any certificate that was current before is retired;
 *  3. the replacement's own state row names the thumbprint it holds.
 *
 * Half of that is worse than none of it. A completed record with no current certificate is a clinic that was moved and cannot be reached; a
 * current certificate with no approved record is a machine that promoted itself; a state row naming a thumbprint the record does not is a
 * machine lying about which one it holds.
 *
 * **Why the write is shaped this way.** The row is read `FOR UPDATE`, so two promotions of the same record serialise and the second finds it
 * completed and is refused by the same rule the first passed. The refusal is a returned value rather than a thrown error, because it is an
 * expected answer, not a fault - but the transaction it returns from has written nothing. Both the record write and the state write check the
 * rows they touched: a write that matched nothing would leave the answer saying `promoted` over a record that did not move, which is the
 * failure this module exists to prevent, so it throws and the transaction rolls back.
 *
 * **Which connection it runs on.** The owner's. The application role may read `installation_transfers` - `prisma/roles.sql` revokes the writes,
 * not the reads - but `SELECT ... FOR UPDATE` needs `UPDATE` as well as `SELECT`, so the first statement of a promotion is refused for
 * `clinic_app`, and every write after it would be too. That is the design working, not a limitation to route around: it is what stops a demoted
 * host, which runs as the application role, from un-demoting itself. The machine that promotes is the one holding the operator's connection, and
 * the cases in `server/tests/transfer/promotion.test.ts` assert the refusal as well as the promotion.
 *
 * **The state row must exist.** The promotion writes the certificate into the installation's own row and refuses if there is none, rather than
 * creating one: an installation without a state row has never been set up, and inventing a row here would also invent its `mode`. On a
 * replacement that row arrives with the restored copy, which is the case this is for.
 *
 * **Why the caller owns the transaction.** This module takes the client rather than reaching for one, the way `shared/external-operations.ts`
 * does: the writes above are only correct inside a single transaction, and a function that could open its own would be one call away from
 * being used outside the one it needs. The client type is imported with `import type`, so nothing here loads Prisma at runtime.
 *
 * **What it still does not prove.** It does not prove the demoted host has stopped, and it does not stop it from writing to its own copy. It
 * makes the clinic's record say which certificate is current; a workstation that only talks to the machine holding that certificate is what
 * makes a returning host useless, and that refusal belongs to the pairing path. §19.5 (`master-plan-r3.md:1866`) is why this module does not
 * claim a remote fence.
 */

import { randomUUID } from 'node:crypto';

import type { Prisma } from '@prisma/client';

import { promotionRefusal, type TransferRecord, type TransferState } from './installation-transfer';

export interface PromotionInput {
  /** The approved transfer this promotion is performed under. */
  transferId: string;
  /** This machine's installation id. Must be the one the record says the clinic was moved to. */
  installation: string;
  /** The certificate this machine holds, as the pairing exchange sees it. Compared, never stored unread. */
  presentedThumbprint: string;
  /** Who performed it, for the record. Optional: a promotion run from a script has nobody to name. */
  performedBy?: string | null;
}

export type PromotionResult =
  | {
      kind: 'promoted';
      transferId: string;
      installation: string;
      thumbprint: string;
      /** The thumbprint of the machine the record demoted, or null when the record had none. History only. */
      previousThumbprint: string | null;
    }
  | { kind: 'refused'; sentence: string };

interface TransferRow {
  id: string;
  from_installation: string;
  to_installation: string;
  certificate_thumbprint: string;
  previous_thumbprint: string | null;
  recovery_point: string | null;
  backup_age_seconds: number | null;
  state: string;
  terms: unknown;
}

const toRecord = (row: TransferRow): TransferRecord => ({
  id: row.id,
  fromInstallation: row.from_installation,
  toInstallation: row.to_installation,
  certificateThumbprint: row.certificate_thumbprint,
  previousThumbprint: row.previous_thumbprint,
  recoveryPoint: row.recovery_point,
  backupAgeSeconds: row.backup_age_seconds,
  state: row.state as TransferState,
  terms: (row.terms ?? null) as Record<string, unknown> | null,
});

/**
 * Promote this machine under an approved transfer, or refuse and write nothing.
 *
 * Throws only on a fault - a database that stops answering, a constraint the record contradicts, a write that matched no row - and a throw
 * rolls the caller's transaction back. Every answer a person has to act on is a `refused` result with the sentence to show them.
 */
export const promote = async (tx: Prisma.TransactionClient, input: PromotionInput): Promise<PromotionResult> => {
  const rows = await tx.$queryRaw<TransferRow[]>`
    SELECT id, from_installation, to_installation, certificate_thumbprint, previous_thumbprint,
           recovery_point, backup_age_seconds, state, terms
      FROM installation_transfers
     WHERE id = ${input.transferId}
       FOR UPDATE`;
  const row = rows[0] ?? null;
  const record = row === null ? null : toRecord(row);

  const refusal = promotionRefusal(record, input.presentedThumbprint);
  if (refusal !== null) return { kind: 'refused', sentence: refusal };

  // The record names the machine the clinic was moved to, and only that machine may perform the promotion. A record that says otherwise is a
  // machine promoting itself with someone else's approval.
  if (record !== null && record.toInstallation !== input.installation) {
    return {
      kind: 'refused',
      sentence:
        `the transfer record moves the clinic to ${record.toInstallation}, and this computer is ${input.installation}, so this promotion ` +
        'is not the one the record approved',
    };
  }

  // The machine being demoted, for the record's history column. Read from that machine's own current certificate rather than trusted from the
  // record, whose copy may predate it - and rather than from the caller, whose value is only ever compared.
  const demoted = record === null
    ? []
    : await tx.$queryRaw<{ thumbprint: string }[]>`
        SELECT thumbprint FROM installation_certificates
         WHERE installation = ${record.fromInstallation} AND is_current
         LIMIT 1`;
  const previousThumbprint = demoted[0]?.thumbprint ?? record?.previousThumbprint ?? null;

  // Any certificate that was current for this machine is retired first: the partial unique index allows one current row, and the retirement is
  // what makes room for the new one rather than a write that has to be ordered by luck.
  await tx.$executeRaw`
    UPDATE installation_certificates
       SET is_current = false, retired_at = now()
     WHERE installation = ${input.installation} AND is_current`;

  const thumbprint = input.presentedThumbprint.trim().toUpperCase();

  await tx.$executeRaw`
    INSERT INTO installation_certificates (id, installation, thumbprint, is_current, transfer_id)
    VALUES (${randomUUID()}, ${input.installation}, ${thumbprint}, true, ${input.transferId})`;

  // `fence_closed_at` is the moment the old host stopped being the authority, and this is that moment: the promotion is what takes the clinic
  // over, so it is written here, by the database, in the same statement as `completed_at`. Nothing else writes it. Without it every promoted
  // transfer carries a null fence, the activation refuses it for missing isolation evidence, and the downtime this slice exists to record stays
  // null for every real move - the record would say "completed" and nothing would say how long the clinic was down.
  const completed = await tx.$executeRaw`
    UPDATE installation_transfers
       SET state = 'completed', completed_at = now(), fence_closed_at = now(),
           previous_thumbprint = ${previousThumbprint}, updated_at = now()
     WHERE id = ${input.transferId}`;
  // A write that matched no row is the failure this module is about: the certificate would go current while the record stayed `approved`, and
  // the answer would still say `promoted`.
  if (completed !== 1) {
    throw new Error(
      `the promotion wrote the certificate but the transfer row ${input.transferId} was not updated (${completed} row(s)), so the record ` +
        'and the machine would disagree'
    );
  }

  // The replacement's own state row names the certificate it holds. This is the machine's answer about itself, written in the same transaction
  // so that it can never disagree with the record it was promoted under.
  const stateWritten = await tx.$executeRaw`
    UPDATE installation_states
       SET certificate_thumbprint = ${thumbprint}, updated_at = now()
     WHERE id = 'installation'`;
  if (stateWritten !== 1) {
    throw new Error(
      `the promotion completed the transfer but wrote no installation state row (${stateWritten} row(s)), so this machine does not record ` +
        'the certificate it holds'
    );
  }

  return {
    kind: 'promoted',
    transferId: input.transferId,
    installation: input.installation,
    thumbprint,
    previousThumbprint,
  };
};
