import { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { runAsOrganization } from '../../shared/request-context';
import type { AuditedResource } from './audit.registry';
import { findNamesByIds as findPlatformAdminNames } from '../platform-admin/platform-admin.repository';

const ACTOR_SELECT = { id: true, first_name: true, last_name: true, email: true } as const;
/** 027: a platform administrator acting as support, shown beside the entry (never an e-mail or a role detail). */

export interface AuditFilters {
  organization_id: string;
  entity_type?: string;
  entity_id?: string;
  action?: Prisma.AuditLogWhereInput['action'];
  user_id?: string;
  support_session?: string;
  from?: Date;
  to?: Date;
}

const whereOf = (f: AuditFilters): Prisma.AuditLogWhereInput => ({
  organization_id: f.organization_id,
  ...(f.entity_type ? { entity_type: f.entity_type } : {}),
  ...(f.entity_id ? { entity_id: f.entity_id } : {}),
  ...(f.action ? { action: f.action } : {}),
  ...(f.user_id ? { user_id: f.user_id } : {}),
  ...(f.support_session ? { support_session_id: f.support_session } : {}),
  ...(f.from || f.to ? { created_at: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
});

export interface NewAuditLog {
  /** AUDT-01: assigned when the entry is first handed over, so every retry of the same entry writes the same row once. */
  id?: string;
  organization_id: string;
  branch_id?: string | null;
  user_id: string | null;
  impersonator_id?: string | null;
  support_session_id?: string | null;
  system_actor?: boolean;
  action: Prisma.AuditLogUncheckedCreateInput['action'];
  entity_type: string;
  entity_id: string;
  description: string;
  changes?: Record<string, unknown> | null;
  ip_address?: string | null;
  user_agent?: string | null;
}

/**
 * Append-only write (the table has an immutability trigger - no update/delete exists here on purpose). AUDT-01: an entry that carries an `id` is
 * written idempotently - a retry of a job whose insert committed but whose acknowledgement was lost (worker killed, Redis blip), the reconcile run,
 * or the direct fallback after a queue error finds the primary key taken and answers null: already written. A duplicate could never be removed.
 */
export const createWithin = (tx: Prisma.TransactionClient, { changes, ...data }: NewAuditLog) =>
  tx.auditLog.create({ data: { ...data, changes: changes == null ? Prisma.JsonNull : (changes as Prisma.InputJsonValue) } });

export const create = async (entry: NewAuditLog) => {
  try {
    // 028: an entry always names its organisation - it is written as that organisation (row-level security).
    return await runAsOrganization(entry.organization_id, () => createWithin(prisma, entry));
  } catch (err) {
    // The only unique constraint of the table is its primary key, so P2002 with an id supplied means this very entry is already stored.
    if (entry.id && err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return null;
    throw err;
  }
};

export const findMany = async (filters: AuditFilters, skip: number, take: number) => {
  const rows = await prisma.auditLog.findMany({
    where: whereOf(filters),
    include: { user: { select: ACTOR_SELECT } },
    orderBy: { created_at: 'desc' },
    skip,
    take,
  });
  // B4 (SEC-07): the platform administrators' names come from the bypass client, not from a join the application role cannot make.
  const names = await findPlatformAdminNames([...new Set(rows.map((r) => r.impersonator_id).filter((id): id is string => !!id))]);
  return rows.map((row) => ({ ...row, impersonator: row.impersonator_id ? names.get(row.impersonator_id) ?? null : null }));
};

export const count = (filters: AuditFilters) => prisma.auditLog.count({ where: whereOf(filters) });

export const findOrganizationTimezone = (organization_id: string) =>
  prisma.organization.findUniqueOrThrow({ where: { id: organization_id }, select: { timezone: true } });

/** 021 US2: the update trail of several records of one type, oldest first, with who made each change. */
export const findUpdatesOf = (organization_id: string, entity_type: string, entity_ids: readonly string[]) =>
  prisma.auditLog.findMany({
    where: { organization_id, entity_type, entity_id: { in: [...entity_ids] }, action: 'update' },
    select: {
      id: true, entity_id: true, description: true, changes: true, created_at: true,
      user: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
    },
    orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
  });

/**
 * Current state of the record an update/delete is about to touch (research R3). The delegate is
 * chosen by the registry, so this is the one place that needs a dynamic Prisma call.
 */
export const snapshot = async (resource: AuditedResource, id: string): Promise<Record<string, unknown> | null> => {
  const delegate = prisma[resource.model] as unknown as {
    findUnique: (args: { where: { id: string }; include?: Record<string, unknown> }) => Promise<Record<string, unknown> | null>;
  };
  return delegate.findUnique({ where: { id }, ...(resource.include ? { include: resource.include } : {}) });
};
