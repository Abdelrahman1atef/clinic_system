import type { Prisma, PlatformAuditOutcome } from '@prisma/client';
// 028: cross-organisation by design — the audited bypass client (tests/architecture/bypass-usage.test.ts).
// The audited bypass client: its queries are NOT filtered by the row-level policies, which is why it is not named `prisma` here.
import { bypassDb as bypassPrisma } from '../../config/db-bypass';

/**
 * 027 (data-model.md *PlatformAuditLog*): the immutable platform audit trail — the table's trigger refuses UPDATE and
 * DELETE, so this repository only creates and reads.
 */
export const create = (data: Prisma.PlatformAuditLogUncheckedCreateInput) => bypassPrisma.platformAuditLog.create({ data });

export interface AuditFilters {
  admin?: string;
  organization?: string;
  action?: string;
  outcome?: PlatformAuditOutcome;
  from?: Date;
  to?: Date;
  /** Support's view: entries about a clinic, plus their own. Absent = everything. */
  visibleToAdmin?: string;
}

const whereOf = (f: AuditFilters): Prisma.PlatformAuditLogWhereInput => ({
  ...(f.admin ? { platform_admin_id: f.admin } : {}),
  ...(f.organization ? { organization_id: f.organization } : {}),
  ...(f.action ? { action: { startsWith: f.action } } : {}),
  ...(f.outcome ? { outcome: f.outcome } : {}),
  ...(f.from || f.to ? { created_at: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
  ...(f.visibleToAdmin ? { OR: [{ organization_id: { not: null } }, { platform_admin_id: f.visibleToAdmin }] } : {}),
});

const INCLUDE = {
  platform_admin: { select: { id: true, name: true } },
  organization: { select: { id: true, name: true, slug: true } },
} as const;

export const findMany = (filters: AuditFilters, skip: number, take: number) =>
  bypassPrisma.platformAuditLog.findMany({ where: whereOf(filters), include: INCLUDE, orderBy: [{ created_at: 'desc' }, { id: 'desc' }], skip, take });

export const count = (filters: AuditFilters) => bypassPrisma.platformAuditLog.count({ where: whereOf(filters) });

/** A clinic's own platform-audit entries (its page in the console). */
export const findForOrganization = (organization_id: string, skip: number, take: number) =>
  bypassPrisma.platformAuditLog.findMany({ where: { organization_id }, include: INCLUDE, orderBy: [{ created_at: 'desc' }, { id: 'desc' }], skip, take });

export const countForOrganization = (organization_id: string) => bypassPrisma.platformAuditLog.count({ where: { organization_id } });
