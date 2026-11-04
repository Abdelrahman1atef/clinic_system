import { Prisma, type TenantDeletionStatus } from '@prisma/client';
import prisma from '../../config/db';
import { bypassDb } from '../../config/db-bypass';
import { delegateOf } from '../../shared/tenant-tables';

/**
 * 034 (MVP v1.30 §25 L5–L10): a clinic's deletion and the removal of its content. Every call runs inside the
 * organisation's context (`runAsOrganization`) through the application role — the removal itself is bounded by row-level
 * security to the clinic being deleted.
 */
const OPEN = ['scheduled', 'confirmed', 'running'] as const;

export const findOpen = (organization_id: string) =>
  prisma.tenantDeletion.findFirst({ where: { organization_id, status: { in: [...OPEN] } }, orderBy: { created_at: 'desc' } });

export const history = (organization_id: string) =>
  prisma.tenantDeletion.findMany({ where: { organization_id }, orderBy: { created_at: 'desc' }, take: 20 });

export const create = (data: Prisma.TenantDeletionUncheckedCreateInput) => prisma.tenantDeletion.create({ data });

export const findById = (id: string) => prisma.tenantDeletion.findUnique({ where: { id } });

export const update = (id: string, data: Prisma.TenantDeletionUncheckedUpdateInput) => prisma.tenantDeletion.update({ where: { id }, data });

/** Changes the deletion only while it is still in one of `from` (compare-and-set). False when it moved first. */
export const updateIf = async (id: string, from: readonly TenantDeletionStatus[], data: Prisma.TenantDeletionUncheckedUpdateManyInput): Promise<boolean> =>
  (await prisma.tenantDeletion.updateMany({ where: { id, status: { in: [...from] } }, data })).count === 1;

/** True while a deletion of the clinic is running (its content is being removed). */
export const isRunning = async (organization_id: string): Promise<boolean> =>
  (await prisma.tenantDeletion.count({ where: { organization_id, status: 'running' } })) > 0;

export const organizationFacts = (organization_id: string) =>
  prisma.organization.findUnique({ where: { id: organization_id }, select: { id: true, slug: true, status: true, status_changed_at: true } });

// ---- removal --------------------------------------------------------------------------------------------------------------

type Delegate = {
  deleteMany: (args: object) => Promise<{ count: number }>;
  updateMany: (args: object) => Promise<{ count: number }>;
};

const delegate = (model: string): Delegate => {
  const found = (prisma as unknown as Record<string, Delegate | undefined>)[delegateOf(model)];
  if (!found || typeof found.deleteMany !== 'function') throw new Error(`tenant-deletion: no Prisma delegate for ${model}`);
  return found;
};

/** Empties optional links of the clinic's rows before the tables they point to are cleared. */
export const clearLink = async (model: string, organization_id: string, columns: readonly string[]): Promise<number> => {
  let count = 0;
  for (const column of columns) {
    count += (await delegate(model).updateMany({ where: { organization_id, [column]: { not: null } }, data: { [column]: null } })).count;
  }
  return count;
};

/** Tables the application role may not delete from (063: signed e-invoice documents); the clinic's own deletion removes them through the audited bypass client. */
const BYPASS_DELETE = new Set(['EInvoiceDocument']);

/** Removes every row of one table for the clinic. */
export const deleteAll = async (model: string, organization_id: string): Promise<number> => {
  if (BYPASS_DELETE.has(model)) return (await bypassDb.eInvoiceDocument.deleteMany({ where: { organization_id } })).count;
  return (await delegate(model).deleteMany({ where: { organization_id } })).count;
};

/** Storage keys of the clinic's export archives (removed with its files). */
export const exportArchiveKeys = async (organization_id: string): Promise<string[]> =>
  (await prisma.tenantExport.findMany({ where: { organization_id, storage_key: { not: null }, removed_at: null }, select: { storage_key: true } }))
    .map((r) => r.storage_key as string);

export const userIds = async (organization_id: string): Promise<{ id: string; identity_id: string }[]> =>
  prisma.user.findMany({ where: { organization_id }, select: { id: true, identity_id: true } });

/** Kept because audit entries point at them — every personal detail cleared, no way to sign in (§25 L9). */
export const anonymiseUser = (id: string) =>
  prisma.user.update({
    where: { id },
    data: {
      email: `deleted+${id}@deleted.invalid`,
      first_name: 'Deleted',
      last_name: 'user',
      first_name_ar: null,
      last_name_ar: null,
      phone: null,
      avatar: null,
      avatar_bytes: null,
      // Not a bcrypt hash — no password can ever match it.
      password_hash: '!deleted',
      employee_number: null,
      license_number: null,
      specialty: null,
      preferences: {},
      totp_secret: Prisma.DbNull,
      totp_last_step: null,
      mfa_enrolled_at: null,
      recovery_codes: [],
      status: 'inactive',
      default_room_id: null,
    },
  });

export const anonymiseBranches = (organization_id: string) =>
  prisma.branch.updateMany({ where: { organization_id }, data: { name: 'Deleted branch', name_ar: 'فرع محذوف', address: null, phone: null, email: null } as Prisma.BranchUpdateManyMutationInput });

/** The tombstone: names replaced, contacts and logo cleared, status `deleted`, the change recorded (§25 L9–L10). */
export const tombstone = (organization_id: string, at: Date, from: Prisma.OrganizationStatusChangeUncheckedCreateInput['from_status']) =>
  prisma.$transaction(async (tx) => {
    await tx.organization.update({
      where: { id: organization_id },
      data: {
        name: 'Deleted clinic', name_ar: 'عيادة محذوفة', email: null, phone: null, website: null, tax_id: null, license_number: null,
        logo: null, logo_bytes: null, status: 'deleted', status_changed_at: at, deleted_at: at,
      },
    });
    await tx.organizationStatusChange.create({
      data: { organization_id, from_status: from, to_status: 'deleted', reason: 'Scheduled deletion executed', created_at: at },
    });
  });
