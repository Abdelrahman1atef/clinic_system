import { Prisma } from '@prisma/client';
import prisma from '../../config/db';

export const transaction = <T>(run: (tx: Prisma.TransactionClient) => Promise<T>) => prisma.$transaction(run);

export const create = (data: Prisma.BranchUncheckedCreateInput, tx: Prisma.TransactionClient) => tx.branch.create({ data });

export const findMany = (organization_id: string) => prisma.branch.findMany({ where: { organization_id }, orderBy: { created_at: 'asc' } });

export const findById = (id: string, organization_id: string) => prisma.branch.findFirst({ where: { id, organization_id } });

export const findByOrgAndCode = (organization_id: string, code: string) =>
  prisma.branch.findFirst({ where: { organization_id, code } });

export const update = (id: string, data: Prisma.BranchUncheckedUpdateInput) => prisma.branch.update({ where: { id }, data });

export const softDelete = (id: string) => prisma.branch.update({ where: { id }, data: { status: 'inactive' } });

export const countByOrganization = (organization_id: string, tx: Prisma.TransactionClient) => tx.branch.count({ where: { organization_id } });

export const countActive = (organization_id: string) => prisma.branch.count({ where: { organization_id, status: 'active' } });

export const countMainBranches = (organization_id: string, excludeId?: string) =>
  prisma.branch.count({ where: { organization_id, is_main: true, ...(excludeId ? { id: { not: excludeId } } : {}) } });

/** Spec §5 rule 2: exactly one main branch — demote siblings and promote the target in one transaction. */
export const promoteToMainWithin = async (
  tx: Prisma.TransactionClient, organization_id: string, id: string, data: Prisma.BranchUncheckedUpdateInput
) => {
  await tx.branch.updateMany({ where: { organization_id, id: { not: id }, is_main: true }, data: { is_main: false } });
  return tx.branch.update({ where: { id }, data: { ...data, is_main: true } });
};

export const promoteToMain = (organization_id: string, id: string, data: Prisma.BranchUncheckedUpdateInput) =>
  prisma.$transaction((tx) => promoteToMainWithin(tx, organization_id, id, data));

/** Audit G12: the clinic's time zone, for "today" in the usage check below. */
export const findOrganizationTimezone = (organization_id: string) => prisma.organization.findUnique({ where: { id: organization_id }, select: { timezone: true } });

/** Spec §5 rule 3: active patients or appointments from `today` (the clinic's day, stored as that date at UTC midnight) onwards block deactivation. */
export const countActiveUsage = async (branch_id: string, today: Date) => {
  const [patients, appointments] = await Promise.all([
    prisma.patient.count({ where: { branch_id, status: 'active' } }),
    prisma.appointment.count({ where: { branch_id, date: { gte: today }, status: { notIn: ['cancelled', 'completed', 'no_show'] } } }),
  ]);
  return patients + appointments;
};

// ---- 047 (MVP v1.45 §6 rule 35): branch access -------------------------------------------------------------------------

/** The member's default branch and the branches they are assigned to. */
export const findMemberBranches = (user_id: string, organization_id: string) =>
  prisma.user.findFirst({ where: { id: user_id, organization_id }, select: { branch_id: true, branches: { select: { branch_id: true } } } });

/** Whether one of the member's roles grants `branches:access_all` (every branch of the clinic). */
export const holdsAllBranches = async (user_id: string) =>
  (await prisma.userRole.count({
    where: { user_id, role: { role_permissions: { some: { permission: { resource: 'branches', action: 'access_all' } } } } },
  })) > 0;

/** The members of a branch (a notice sent "to the branch") — assigned to it, or with it as their default. */
export const findBranchMemberIds = async (branch_id: string) =>
  (await prisma.user.findMany({ where: { OR: [{ branch_id }, { branches: { some: { branch_id } } }] }, select: { id: true } })).map((m) => m.id);

/** Replaces a member's branches (the default among them) in one transaction. */
export const setMemberBranches = (
  user_id: string,
  branch_ids: readonly string[],
  staff_codes: ReadonlyMap<string, string | null> = new Map()
) =>
  prisma.$transaction(async (tx) => {
    await tx.userBranch.deleteMany({ where: { user_id, branch_id: { notIn: [...branch_ids] } } });
    for (const branch_id of branch_ids) {
      // 064 (owner 2026-12-30): the staff code belongs to the membership row of one branch. A branch the caller did not
      // name keeps the code it already has, so a save that only moves the default branch never erases a code by silence.
      const code = staff_codes.has(branch_id) ? { staff_code: staff_codes.get(branch_id) } : {};
      await tx.userBranch.upsert({ where: { user_id_branch_id: { user_id, branch_id } }, update: code, create: { user_id, branch_id, ...code } });
    }
  });
