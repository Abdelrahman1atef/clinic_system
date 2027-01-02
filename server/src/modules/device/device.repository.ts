import { createHash, randomBytes } from 'crypto';
import prisma from '../../config/db';
import { bypassDb } from '../../config/db-bypass';
import { createWithin as recordWithin } from '../audit/audit.repository';

/**
 * 079 WP-04 T132-01 (multi-device): the pairing code and the machines it admits.
 *
 * Two rules shape this repository and neither is a style choice:
 *
 *  - **The code is stored as a SHA-256, never in the clear.** It is a door key that a person reads off one screen and types on another; a database
 *    read must not hand someone a working one.
 *  - **Single use is structural.** The code is claimed with `updateMany({ where: { id, redeemed_at: null } })` inside the same transaction that
 *    creates the device, so two exchanges racing the same code cannot both win - one gets 0 rows. A check followed by a write would let them.
 *
 * The code is looked up before any clinic is known - the code is what selects the clinic - so that read goes through the audited bypass client,
 * the same way a session key does. Everything after it runs in the clinic's own context.
 */

/** No 0/O/1/I: a code is read aloud, typed on a phone and written on a whiteboard. 32 characters of alphabet, 8 of code, 40 bits. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 8;

export const hashCode = (code: string): string => createHash('sha256').update(code.trim().toUpperCase()).digest('hex');

export const generateCode = (): string => {
  const bytes = randomBytes(CODE_LENGTH);
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) code += ALPHABET[bytes[i] % ALPHABET.length];
  return code;
};

/**
 * The code and the record of who minted it, in one transaction. A pairing code is a security action with an actor, and a code that survived an
 * entry that was lost would be a door with no record of who opened it - so the two are one write, and the repository owns the transaction the
 * service cannot open (a service that imported the client would be the layering rule's exception, not its shape).
 */
export const createCodeWithAudit = (organization_id: string, code_hash: string, expires_at: Date, created_by: string, lifetime_minutes: number) =>
  prisma.$transaction(async (tx) => {
    const row = await tx.devicePairingCode.create({ data: { organization_id, code_hash, expires_at, created_by } });
    await recordWithin(tx, {
      organization_id,
      user_id: created_by,
      action: 'create',
      entity_type: 'device_pairing_code',
      entity_id: row.id,
      description: `pairing code minted - a machine may join this clinic with it for ${lifetime_minutes} minutes`,
    });
    return row;
  });

/** The row a code names, live or not: the caller decides what an expired or redeemed one means. Read before any clinic is known. */
export const findCodeByHash = (code_hash: string) =>
  bypassDb.devicePairingCode.findUnique({ where: { code_hash }, select: { id: true, organization_id: true, expires_at: true, redeemed_at: true, created_by: true } });

/**
 * Claim the code and admit the machine, or neither. The claim is the guard: `redeemed_at: null` in the `where` means a code that was redeemed a
 * millisecond ago cannot be redeemed again, and the device row is written in the same transaction so a crash leaves no half-admission.
 */
export const redeem = async (input: { code_id: string; organization_id: string; name: string; root_fingerprint: string; at: Date; minted_by: string | null }) =>
  prisma.$transaction(async (tx) => {
    const claimed = await tx.devicePairingCode.updateMany({
      where: { id: input.code_id, redeemed_at: null },
      data: { redeemed_at: input.at },
    });
    if (claimed.count === 0) return null;
    const device = await tx.clinicDevice.create({
      data: {
        organization_id: input.organization_id,
        name: input.name,
        root_fingerprint: input.root_fingerprint,
        pairing_code_id: input.code_id,
        enrolled_at: input.at,
      },
    });
    // The question the device table exists to answer is "which machines joined this clinic, and who let them in". The machine has no session to
    // attribute the join to, so the actor recorded is the code's minter - the person who read the code off the host and handed it over.
    await recordWithin(tx, {
      organization_id: input.organization_id,
      user_id: input.minted_by,
      action: 'create',
      entity_type: 'clinic_device',
      entity_id: device.id,
      description: "a machine joined this clinic with a pairing code; the actor is the code's minter, not the machine",
    });
    return device;
  });

export const listDevices = (organization_id: string) =>
  prisma.clinicDevice.findMany({ where: { organization_id }, orderBy: [{ revoked_at: 'asc' }, { enrolled_at: 'desc' }] });
