// 079 WP-12 T080-01: departments are tenant rows like every other clinic table, so they go through the request's own
// client (`db`) and the tenant policy applies. No bypass here: nothing about a department is cross-organisation.
import type { Prisma } from '@prisma/client';
import db from '../../config/db';

export const list = (organization_id: string, branch_id?: string) =>
  db.department.findMany({
    where: { organization_id, ...(branch_id ? { branch_id } : {}) },
    orderBy: [{ branch_id: 'asc' }, { name: 'asc' }],
    select: {
      id: true, branch_id: true, name: true, name_ar: true, status: true,
      _count: { select: { members: true, services: true } },
    },
  });

export const find = (id: string, organization_id: string) =>
  db.department.findFirst({
    where: { id, organization_id },
    select: {
      id: true, organization_id: true, branch_id: true, name: true, name_ar: true, status: true,
      members: { select: { user_id: true } },
      services: { select: { service_id: true } },
    },
  });

export const nameTaken = async (branch_id: string, name: string, exceptId?: string): Promise<boolean> =>
  (await db.department.count({ where: { branch_id, name, ...(exceptId ? { id: { not: exceptId } } : {}) } })) > 0;

export const branchExists = async (branch_id: string, organization_id: string): Promise<boolean> =>
  (await db.branch.count({ where: { id: branch_id, organization_id } })) > 0;

export const create = (data: Prisma.DepartmentUncheckedCreateInput) => db.department.create({ data });

export const update = (id: string, data: Prisma.DepartmentUncheckedUpdateInput) => db.department.update({ where: { id }, data });

export const remove = (id: string) => db.department.delete({ where: { id } });

/** A person works in a branch when it is their default branch or one of their worked branches. */
export const userWorksInBranch = async (user_id: string, branch_id: string, organization_id: string): Promise<boolean> => {
  const user = await db.user.findFirst({ where: { id: user_id, organization_id }, select: { branch_id: true } });
  if (!user) return false;
  if (user.branch_id === branch_id) return true;
  return (await db.userBranch.count({ where: { user_id, branch_id, organization_id } })) > 0;
};

export const serviceInBranch = async (service_id: string, branch_id: string, organization_id: string): Promise<boolean> =>
  (await db.service.count({ where: { id: service_id, branch_id, organization_id } })) > 0;

export const addMember = (organization_id: string, department_id: string, user_id: string) =>
  db.departmentMember.create({ data: { organization_id, department_id, user_id } });

export const removeMember = (department_id: string, user_id: string) =>
  db.departmentMember.deleteMany({ where: { department_id, user_id } });

export const addService = (organization_id: string, department_id: string, service_id: string) =>
  db.departmentService.create({ data: { organization_id, department_id, service_id } });

export const removeService = (department_id: string, service_id: string) =>
  db.departmentService.deleteMany({ where: { department_id, service_id } });
