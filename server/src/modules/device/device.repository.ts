import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import prisma from '../../config/db';
import { bypassDb } from '../../config/db-bypass';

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

/** Same length and constant time: an unknown code and a known-but-expired one answer alike, so the exchange says nothing about which it was. */
export const sameHash = (a: string, b: string): boolean => {
  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  return left.length === right.length && timingSafeEqual(left, right);
};

export const createCode = (organization_id: string, code_hash: string, expires_at: Date, created_by: string | null) =>
  prisma.devicePairingCode.create({ data: { organization_id, code_hash, expires_at, created_by } });

/** The row a code names, live or not: the caller decides what an expired or redeemed one means. Read before any clinic is known. */
export const findCodeByHash = (code_hash: string) =>
  bypassDb.devicePairingCode.findUnique({ where: { code_hash }, select: { id: true, organization_id: true, expires_at: true, redeemed_at: true } });

/**
 * Claim the code and admit the machine, or neither. The claim is the guard: `redeemed_at: null` in the `where` means a code that was redeemed a
 * millisecond ago cannot be redeemed again, and the device row is written in the same transaction so a crash leaves no half-admission.
 */
export const redeem = async (input: { code_id: string; organization_id: string; name: string; root_fingerprint: string; at: Date }) =>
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
    return device;
  });

export const findDevice = (id: string, organization_id: string) =>
  prisma.clinicDevice.findFirst({ where: { id, organization_id } });

export const revoke = (id: string, organization_id: string, at: Date) =>
  prisma.clinicDevice.updateMany({ where: { id, organization_id, revoked_at: null }, data: { revoked_at: at } });

export const listDevices = (organization_id: string) =>
  prisma.clinicDevice.findMany({ where: { organization_id }, orderBy: [{ revoked_at: 'asc' }, { enrolled_at: 'desc' }] });
