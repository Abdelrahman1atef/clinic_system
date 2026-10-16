import { Prisma } from '@prisma/client';
import prisma from '../../config/db';

export const create = (data: Prisma.BranchUncheckedCreateInput) => prisma.branch.create({ data });

export const findMany = (organization_id: string) => prisma.branch.findMany({ where: { organization_id }, orderBy: { created_at: 'asc' } });

export const findById = (id: string, organization_id: string) => prisma.branch.findFirst({ where: { id, organization_id } });

export const findByOrgAndCode = (organization_id: string, code: string) =>
  prisma.branch.findFirst({ where: { organization_id, code } });

export const update = (id: string, data: Prisma.BranchUncheckedUpdateInput) => prisma.branch.update({ where: { id }, data });

export const softDelete = (id: string) => prisma.branch.update({ where: { id }, data: { status: 'inactive' } });

export const countByOrganization = (organization_id: string) => prisma.branch.count({ where: { organization_id } });

export const countActive = (organization_id: string) => prisma.branch.count({ where: { organization_id, status: 'active' } });

export const countMainBranches = (organization_id: string, excludeId?: string) =>
  prisma.branch.count({ where: { organization_id, is_main: true, ...(excludeId ? { id: { not: excludeId } } : {}) } });

/** Spec §5 rule 2: exactly one main branch — demote siblings and promote the target in one transaction. */
export const promoteToMain = (organization_id: string, id: string, data: Prisma.BranchUncheckedUpdateInput) =>
  prisma.$transaction(async (tx) => {
    await tx.branch.updateMany({ where: { organization_id, id: { not: id }, is_main: true }, data: { is_main: false } });
    return tx.branch.update({ where: { id }, data: { ...data, is_main: true } });
  });

/** Spec §5 rule 3: active patients or appointments from today onwards block deactivation. */
export const countActiveUsage = async (branch_id: string) => {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const [patients, appointments] = await Promise.all([
    prisma.patient.count({ where: { branch_id, status: 'active' } }),
    prisma.appointment.count({ where: { branch_id, date: { gte: today }, status: { notIn: ['cancelled', 'completed', 'no_show'] } } }),
  ]);
  return patients + appointments;
};
