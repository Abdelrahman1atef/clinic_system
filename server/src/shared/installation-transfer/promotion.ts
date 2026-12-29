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
 * current certificate with an approved record is a machine that promoted itself; a state row naming a thumbprint the record does not is a
 * machine lying about which one it holds.
 *
 * **Why the write is shaped this way.** The row is read `FOR UPDATE`, so two promotions of the same record serialise and the second finds it
 * completed and is refused by the same rule the first passed. The refusal is a returned value rather than a thrown error, because it is an
 * expected answer, not a fault - but the transaction it returns from has written nothing, and the case that proves it is in
 * `server/tests/transfer/promotion.test.ts`.
 *
 * **What it still does not prove.** It does not prove the demoted host has stopped, and it does not stop it from writing to its own copy. It
 * makes the clinic's record say which certificate is current; a workstation that only talks to the machine holding that certificate is what
 * makes a returning host useless, and that refusal belongs to the pairing path. §19.5 (`master-plan-r3.md:1866`) is why this module does not
 * claim a remote fence.
 */

import { randomUUID } from 'node:crypto';

import prisma from '../../config/db';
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
 * Throws only on a fault - a database that stops answering, a constraint the record contradicts - and a throw rolls the whole transaction
 * back. Every answer a person has to act on is a `refused` result with the sentence to show them.
 */
export const promote = async (input: PromotionInput): Promise<PromotionResult> => {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<TransferRow[]>`
      SELECT id, from_installation, to_installation, certificate_thumbprint, previous_thumbprint,
             recovery_point, backup_age_seconds, state, terms
        FROM installation_transfers
       WHERE id = ${input.transferId}
         FOR UPDATE`;
    const row = rows[0] ?? null;
    const record = row === null ? null : toRecord(row);

    const refusal = promotionRefusal(record, input.presentedThumbprint);
    if (refusal !== null) return { kind: 'refused', sentence: refusal } as const;

    // The record names the machine the clinic was moved to, and only that machine may perform the promotion. A record that says otherwise is
    // a machine promoting itself with someone else's approval.
    if (record !== null && record.toInstallation !== input.installation) {
      return {
        kind: 'refused',
        sentence:
          `the transfer record moves the clinic to ${record.toInstallation}, and this computer is ${input.installation}, so this promotion ` +
          'is not the one the record approved',
      } as const;
    }

    // The machine being demoted, for the record's history column. Read rather than trusted: the record's own value may predate the demoted
    // host's current certificate.
    const demoted = record === null ? [] : await tx.$queryRaw<{ thumbprint: string }[]>`
      SELECT thumbprint FROM installation_certificates
       WHERE installation = ${record.fromInstallation} AND is_current
       LIMIT 1`;
    const previousThumbprint = demoted[0]?.thumbprint ?? record?.previousThumbprint ?? null;

    // Any certificate that was current for this machine is retired first: the partial unique index allows one current row, and the retirement
    // is what makes room for the new one rather than a write that has to be ordered by luck.
    await tx.$executeRaw`
      UPDATE installation_certificates
         SET is_current = false, retired_at = now()
       WHERE installation = ${input.installation} AND is_current`;

    await tx.$executeRaw`
      INSERT INTO installation_certificates (id, installation, thumbprint, is_current, transfer_id)
      VALUES (${randomUUID()}, ${input.installation}, ${input.presentedThumbprint.trim().toUpperCase()}, true, ${input.transferId})`;

    await tx.$executeRaw`
      UPDATE installation_transfers
         SET state = 'completed', completed_at = now(), previous_thumbprint = ${previousThumbprint}, updated_at = now()
       WHERE id = ${input.transferId}`;

    // The replacement's own state row names the certificate it holds. This is the machine's answer about itself, and it is written in the same
    // transaction so that it can never disagree with the record it was promoted under.
    await tx.$executeRaw`
      UPDATE installation_states
         SET certificate_thumbprint = ${input.presentedThumbprint.trim().toUpperCase()}, updated_at = now()
       WHERE id = 'installation'`;

    return {
      kind: 'promoted',
      transferId: input.transferId,
      installation: input.installation,
      thumbprint: input.presentedThumbprint.trim().toUpperCase(),
      previousThumbprint,
    } as const;
  });
};
