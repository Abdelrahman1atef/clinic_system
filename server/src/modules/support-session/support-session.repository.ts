// 028: cross-organisation by design - the audited bypass client (tests/architecture/bypass-usage.test.ts). A support session is
// started by the platform and read by the clinic; every function here names the organisation or the session it is about.
import type { Prisma, SupportSessionEndReason, SupportSessionMode, SupportSessionStatus } from '@prisma/client';
// The audited bypass client: its queries are NOT filtered by the row-level policies, which is why it is not named `prisma` here.
import { bypassDb as bypassPrisma } from '../../config/db-bypass';

const SESSION_SELECT = {
  id: true, organization_id: true, platform_admin_id: true, target_user_id: true, mode: true, ticket_reference: true, reason: true,
  minutes: true, status: true, requested_at: true, approved_by_user_id: true, approved_at: true, declined_by_user_id: true,
  declined_at: true, started_at: true, expires_at: true, ended_at: true, ended_by: true,
  platform_admin: { select: { id: true, name: true, status: true, role: true } },
  target_user: { select: { id: true, first_name: true, last_name: true, status: true } },
  organization: { select: { id: true, name: true, name_ar: true } },
} satisfies Prisma.SupportSessionSelect;

export type SessionRow = Prisma.SupportSessionGetPayload<{ select: typeof SESSION_SELECT }>;

export const findById = (id: string) => bypassPrisma.supportSession.findUnique({ where: { id }, select: SESSION_SELECT });

export interface NewSession {
  organization_id: string;
  platform_admin_id: string;
  target_user_id: string;
  mode: SupportSessionMode;
  ticket_reference: string;
  reason: string;
  minutes: number;
  status: Extract<SupportSessionStatus, 'pending' | 'active'>;
  started_at: Date | null;
  expires_at: Date | null;
}

export const create = (data: NewSession) => bypassPrisma.supportSession.create({ data, select: SESSION_SELECT });

export interface SessionFilters {
  organization_id?: string;
  status?: SupportSessionStatus;
  platform_admin_id?: string;
}

export const list = (filters: SessionFilters, take = 100) =>
  bypassPrisma.supportSession.findMany({
    where: { ...(filters.organization_id ? { organization_id: filters.organization_id } : {}), ...(filters.status ? { status: filters.status } : {}), ...(filters.platform_admin_id ? { platform_admin_id: filters.platform_admin_id } : {}) },
    select: SESSION_SELECT,
    orderBy: { requested_at: 'desc' },
    take,
  });

/** Conditional move: true only for the caller that changed the row (the status was still one of `from`). */
export const moveStatus = async (id: string, from: readonly SupportSessionStatus[], data: Prisma.SupportSessionUncheckedUpdateManyInput): Promise<boolean> =>
  (await bypassPrisma.supportSession.updateMany({ where: { id, status: { in: [...from] } }, data })).count === 1;

export type EndTarget = { organization_id: string } | { platform_admin_id: string } | { target_user_id: string };

/** The ids of the live (active) sessions an ending trigger reaches. */
export const activeIdsFor = async (target: EndTarget): Promise<string[]> =>
  (await bypassPrisma.supportSession.findMany({ where: { ...target, status: 'active' }, select: { id: true } })).map((s) => s.id);

/** Ends every active session matching `target`; returns their ids (the caller busts each one's cache entry). */
export const endActive = async (target: EndTarget, reason: SupportSessionEndReason, at: Date): Promise<string[]> => {
  const ids = await activeIdsFor(target);
  if (ids.length === 0) return ids;
  await bypassPrisma.supportSession.updateMany({ where: { id: { in: ids }, status: 'active' }, data: { status: 'ended', ended_at: at, ended_by: reason } });
  return ids;
};

/** Requests nobody answered since `cutoff` become expired; returns their count. */
export const expirePending = async (cutoff: Date): Promise<number> =>
  (await bypassPrisma.supportSession.updateMany({ where: { status: 'pending', requested_at: { lt: cutoff } }, data: { status: 'expired' } })).count;

/** Active sessions past their end time, ids only (so the sweep can bust each cache entry). */
export const findOverdue = async (now: Date): Promise<string[]> =>
  (await bypassPrisma.supportSession.findMany({ where: { status: 'active', expires_at: { lte: now } }, select: { id: true } })).map((s) => s.id);

export const endOverdue = async (ids: readonly string[], at: Date): Promise<number> =>
  (await bypassPrisma.supportSession.updateMany({ where: { id: { in: [...ids] }, status: 'active' }, data: { status: 'ended', ended_at: at, ended_by: 'expiry' } })).count;

// ---- look-ups the service needs ---------------------------------------------------------------------------------------

export const findOrganization = (id: string) =>
  bypassPrisma.organization.findUnique({ where: { id }, select: { id: true, name: true, locale: true, support_access: true, status: true } });

export const findTarget = (id: string) =>
  bypassPrisma.user.findUnique({
    where: { id },
    select: {
      id: true, organization_id: true, branch_id: true, email: true, first_name: true, last_name: true, status: true,
      user_roles: { select: { role: { select: { slug: true } } } },
    },
  });

/** The target user as the login payload builder needs it (everything `findUserById` of the auth module selects). */
export const findUserForPayload = (id: string) => bypassPrisma.user.findUnique({ where: { id } });

export const findOwners = (organization_id: string) =>
  bypassPrisma.user.findMany({
    where: { organization_id, status: 'active', user_roles: { some: { role: { slug: 'owner' } } } },
    select: { id: true, email: true },
    orderBy: { created_at: 'asc' },
  });

export const findAdmin = (id: string) => bypassPrisma.platformAdmin.findUnique({ where: { id }, select: { id: true, name: true, role: true, status: true } });
