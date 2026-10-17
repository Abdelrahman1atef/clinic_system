import { Prisma, type PlatformAdminStatus, type PlatformRole } from '@prisma/client';
// 028: cross-organisation by design — the audited bypass client (tests/architecture/bypass-usage.test.ts).
import prisma from '../../config/db-bypass';

/**
 * 027 (data-model.md *PlatformAdmin*): every platform administrator read and write. Platform administrators live
 * outside every organisation, so none of these functions takes one.
 */

export type PlatformAdminRow = NonNullable<Awaited<ReturnType<typeof findById>>>;

export const findById = (id: string) => prisma.platformAdmin.findUnique({ where: { id } });

/** E-mail is unique case-insensitively (a `lower(email)` index in the migration). */
export const findByEmail = (email: string) =>
  prisma.platformAdmin.findFirst({ where: { email: { equals: email.trim(), mode: 'insensitive' } } });

export const list = () => prisma.platformAdmin.findMany({ orderBy: [{ created_at: 'asc' }] });

export const create = (data: Prisma.PlatformAdminUncheckedCreateInput) => prisma.platformAdmin.create({ data });

export const countByRoleAndStatus = (role: PlatformRole, status: PlatformAdminStatus) =>
  prisma.platformAdmin.count({ where: { role, status } });

export const anyWithRole = async (role: PlatformRole): Promise<boolean> => (await prisma.platformAdmin.count({ where: { role } })) > 0;

export const update = (id: string, data: Prisma.PlatformAdminUncheckedUpdateInput) => prisma.platformAdmin.update({ where: { id }, data });

/**
 * Accepts a TOTP step only when it is newer than the last accepted one, atomically — a replayed code finds no row
 * to update. Returns whether this call won.
 */
export const claimTotpStep = async (id: string, step: number): Promise<boolean> =>
  (
    await prisma.platformAdmin.updateMany({
      where: { id, OR: [{ totp_last_step: null }, { totp_last_step: { lt: BigInt(step) } }] },
      data: { totp_last_step: BigInt(step) },
    })
  ).count === 1;

/** Replaces the recovery-code set only if it is still the one the caller read (compare-and-swap on the JSON). */
export const swapRecoveryCodes = async (id: string, previous: Prisma.InputJsonValue, next: Prisma.InputJsonValue): Promise<boolean> =>
  (await prisma.platformAdmin.updateMany({ where: { id, recovery_codes: { equals: previous } }, data: { recovery_codes: next } })).count === 1;

/** Clears the authenticator (secret, replay marker, recovery codes) so the next sign-in sets a new one up. */
export const resetFactor = (id: string, status: PlatformAdminStatus) =>
  prisma.platformAdmin.update({
    where: { id },
    data: { totp_secret: Prisma.DbNull, totp_last_step: null, recovery_codes: [], status },
  });

export const touchLogin = (id: string) => prisma.platformAdmin.update({ where: { id }, data: { last_login_at: new Date() } });

/** Every stored authenticator secret box (key rotation and the start-up key check only). */
export const findAllSealed = () => prisma.platformAdmin.findMany({ where: { totp_secret: { not: Prisma.DbNull } }, select: { id: true, totp_secret: true } });

export const saveSealed = (id: string, totp_secret: Prisma.InputJsonValue) => prisma.platformAdmin.update({ where: { id }, data: { totp_secret } });

/** Development quick sign-in only: the oldest active platform owner. */
export const findFirstActiveOwner = () =>
  prisma.platformAdmin.findFirst({ where: { role: 'platform_owner', status: 'active' }, orderBy: { created_at: 'asc' } });
