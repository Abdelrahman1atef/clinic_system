import { Prisma, type PlatformAdminStatus, type PlatformRole } from '@prisma/client';
// 028: cross-organisation by design — the audited bypass client (tests/architecture/bypass-usage.test.ts).
// The audited bypass client: its queries are NOT filtered by the row-level policies, which is why it is not named `prisma` here.
import { bypassDb as bypassPrisma } from '../../config/db-bypass';

/**
 * 027 (data-model.md *PlatformAdmin*): every platform administrator read and write. Platform administrators live
 * outside every organisation, so none of these functions takes one.
 */

export type PlatformAdminRow = NonNullable<Awaited<ReturnType<typeof findById>>>;

/**
 * B4 (audit SEC-07): the clinic's audit list shows who in the platform acted - `{ id, name }` and nothing else about them. It used to
 * join `platform_admins` through the application client; that role no longer holds any privilege on the table, so the names are
 * read here (the audited bypass client) for the ids the page actually holds.
 */
export const findNamesByIds = async (ids: readonly string[]): Promise<Map<string, { id: string; name: string }>> =>
  new Map(
    ids.length === 0
      ? []
      : (await bypassPrisma.platformAdmin.findMany({ where: { id: { in: [...ids] } }, select: { id: true, name: true } })).map((a) => [a.id, a] as const)
  );

export const findById = (id: string) => bypassPrisma.platformAdmin.findUnique({ where: { id } });

/** E-mail is unique case-insensitively (a `lower(email)` index in the migration). */
export const findByEmail = (email: string) =>
  bypassPrisma.platformAdmin.findFirst({ where: { email: { equals: email.trim(), mode: 'insensitive' } } });

export const list = () => bypassPrisma.platformAdmin.findMany({ orderBy: [{ created_at: 'asc' }] });

export const create = (data: Prisma.PlatformAdminUncheckedCreateInput) => bypassPrisma.platformAdmin.create({ data });

export const countByRoleAndStatus = (role: PlatformRole, status: PlatformAdminStatus) =>
  bypassPrisma.platformAdmin.count({ where: { role, status } });

export const anyWithRole = async (role: PlatformRole): Promise<boolean> => (await bypassPrisma.platformAdmin.count({ where: { role } })) > 0;

export const update = (id: string, data: Prisma.PlatformAdminUncheckedUpdateInput) => bypassPrisma.platformAdmin.update({ where: { id }, data });

/**
 * Accepts a TOTP step only when it is newer than the last accepted one, atomically — a replayed code finds no row
 * to update. Returns whether this call won.
 */
export const claimTotpStep = async (id: string, step: number): Promise<boolean> =>
  (
    await bypassPrisma.platformAdmin.updateMany({
      where: { id, OR: [{ totp_last_step: null }, { totp_last_step: { lt: BigInt(step) } }] },
      data: { totp_last_step: BigInt(step) },
    })
  ).count === 1;

/** Replaces the recovery-code set only if it is still the one the caller read (compare-and-swap on the JSON). */
export const swapRecoveryCodes = async (id: string, previous: Prisma.InputJsonValue, next: Prisma.InputJsonValue): Promise<boolean> =>
  (await bypassPrisma.platformAdmin.updateMany({ where: { id, recovery_codes: { equals: previous } }, data: { recovery_codes: next } })).count === 1;

/** Clears the authenticator (secret, replay marker, recovery codes) so the next sign-in sets a new one up. */
export const resetFactor = (id: string, status: PlatformAdminStatus) =>
  bypassPrisma.platformAdmin.update({
    where: { id },
    data: { totp_secret: Prisma.DbNull, totp_last_step: null, recovery_codes: [], status },
  });

export const touchLogin = (id: string) => bypassPrisma.platformAdmin.update({ where: { id }, data: { last_login_at: new Date() } });

/** Every stored authenticator secret box (key rotation and the start-up key check only). */
export const findAllSealed = () => bypassPrisma.platformAdmin.findMany({ where: { totp_secret: { not: Prisma.DbNull } }, select: { id: true, totp_secret: true } });

export const saveSealed = (id: string, totp_secret: Prisma.InputJsonValue) => bypassPrisma.platformAdmin.update({ where: { id }, data: { totp_secret } });

/** Development quick sign-in only: the oldest active platform owner. */
export const findFirstActiveOwner = () =>
  bypassPrisma.platformAdmin.findFirst({ where: { role: 'platform_owner', status: 'active' }, orderBy: { created_at: 'asc' } });
