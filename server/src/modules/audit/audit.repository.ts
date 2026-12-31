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
  /**
   * 064 (owner 2026-12-30): the acting member's staff code in the branch the operation happened in. Resolved here, from
   * the branch rows, so the entry carries it frozen — a code changed later never rewrites what an old entry says.
   */
  actor_staff_code?: string | null;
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

/**
 * 064: the code the actor carried in the branch of the operation (their default branch when the entry names none). One
 * indexed read of the person's own branch rows — a person has a handful, and the checklist must show the branch's code.
 */
const staffCodeOf = async (entry: NewAuditLog): Promise<string | null> => {
  if (!entry.user_id) return null;
  const person = await prisma.user.findUnique({
    where: { id: entry.user_id },
    select: { branch_id: true, branches: { select: { branch_id: true, staff_code: true } } },
  });
  if (!person) return null;
  const wanted = entry.branch_id ?? person.branch_id;
  const row = person.branches.find((b) => b.branch_id === wanted) ?? person.branches.find((b) => b.branch_id === person.branch_id);
  return row?.staff_code ?? null;
};

/**
 * 064: entries written before this release carry no frozen code; the checklist reads the code from the actor and the
 * branch they acted in (one read for the whole page), so history shows a code without the row ever being rewritten.
 */
const staffCodesOfPage = async (rows: { user_id: string | null; branch_id: string | null }[]): Promise<Map<string, string | null>> => {
  const codes = new Map<string, string | null>();
  const ids = [...new Set(rows.map((r) => r.user_id).filter((id): id is string => !!id))];
  if (ids.length === 0) return codes;
  const [branches, people] = await Promise.all([
    prisma.userBranch.findMany({ where: { user_id: { in: ids } }, select: { user_id: true, branch_id: true, staff_code: true } }),
    prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, branch_id: true } }),
  ]);
  for (const row of rows) {
    if (!row.user_id) continue;
    const branch = row.branch_id ?? people.find((p) => p.id === row.user_id)?.branch_id ?? null;
    const hit = branches.find((b) => b.user_id === row.user_id && b.branch_id === branch);
    codes.set(`${row.user_id}:${row.branch_id ?? ''}`, hit?.staff_code ?? null);
  }
  return codes;
};

export const create = async (entry: NewAuditLog) => {
  try {
    // 028: an entry always names its organisation - it is written as that organisation (row-level security).
    // 064: and it freezes the actor's staff code in that branch (the entry may already carry one).
    return await runAsOrganization(entry.organization_id, async () => {
      const actor_staff_code = entry.actor_staff_code ?? (await staffCodeOf(entry));
      return createWithin(prisma, { ...entry, actor_staff_code });
    });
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
  // 064: a row written before the column existed (or by an actor who has no code in that branch) still shows a code when
  // the actor carries one there now.
  const legacy = rows.filter((r) => r.actor_staff_code === null);
  const codes = legacy.length === 0 ? new Map<string, string | null>() : await staffCodesOfPage(legacy);
  return rows.map((row) => ({
    ...row,
    actor_staff_code: row.actor_staff_code ?? codes.get(`${row.user_id}:${row.branch_id ?? ''}`) ?? null,
    impersonator: row.impersonator_id ? names.get(row.impersonator_id) ?? null : null,
  }));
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
