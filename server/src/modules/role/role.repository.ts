import { Prisma } from '@prisma/client';
import prisma from '../../config/db';

const ROLE_SELECT = {
  id: true, organization_id: true, name: true, slug: true, description: true, is_system: true, created_at: true, updated_at: true,
  role_permissions: { select: { scope: true, permission: { select: { resource: true, action: true } } } },
  _count: { select: { user_roles: true } },
} as const;

type RoleRow = Prisma.RoleGetPayload<{ select: typeof ROLE_SELECT }>;

/** Role payload of contracts/endpoints.md: flat `permissions` grants and `user_count`. */
export const toPublic = ({ role_permissions, _count, ...role }: RoleRow) => ({
  ...role,
  permissions: role_permissions.map((rp) => ({ resource: rp.permission.resource, action: rp.permission.action, scope: rp.scope })),
  user_count: _count.user_roles,
});

/** A role's raw grants (permission id + scope) inside one organisation, or null when the role is not there (015 R5). */
export const findGrantRows = async (id: string, organization_id: string) => {
  const role = await prisma.role.findFirst({
    where: { id, organization_id },
    select: { role_permissions: { select: { permission_id: true, scope: true, permission: { select: { resource: true, action: true } } } } },
  });
  return role ? role.role_permissions.map((rp) => ({ permission_id: rp.permission_id, scope: rp.scope, resource: rp.permission.resource, action: rp.permission.action })) : null;
};

export const create = async (data: Prisma.RoleUncheckedCreateInput, grants: ReadonlyArray<{ permission_id: string; scope: Prisma.RolePermissionCreateManyRoleInput['scope'] }> = []) =>
  toPublic(await prisma.role.create({ data: { ...data, ...(grants.length ? { role_permissions: { create: grants.map((g) => ({ ...g })) } } : {}) }, select: ROLE_SELECT }));

export const findMany = async (organization_id: string) =>
  (await prisma.role.findMany({ where: { organization_id }, select: ROLE_SELECT, orderBy: { created_at: 'asc' } })).map(toPublic);

export const findById = async (id: string, organization_id: string) => {
  const role = await prisma.role.findFirst({ where: { id, organization_id }, select: ROLE_SELECT });
  return role ? toPublic(role) : null;
};

export const findBySlug = (organization_id: string, slug: string) =>
  prisma.role.findUnique({ where: { organization_id_slug: { organization_id, slug } }, select: { id: true } });

export const update = async (id: string, data: Prisma.RoleUncheckedUpdateInput) =>
  toPublic(await prisma.role.update({ where: { id }, data, select: ROLE_SELECT }));

export const remove = (id: string) => prisma.role.delete({ where: { id } });

/** Replaces every grant of the role in one transaction. */
export const replacePermissions = async (
  id: string,
  grants: ReadonlyArray<{ resource: string; action: string; scope: 'all' | 'own' | 'summary' | 'financial' }>
) => {
  const permissions = await prisma.permission.findMany({ select: { id: true, resource: true, action: true } });
  const idOf = new Map(permissions.map((p) => [`${p.resource}:${p.action}`, p.id]));
  const rows = grants
    .filter((g) => idOf.has(`${g.resource}:${g.action}`))
    .map((g) => ({ permission_id: idOf.get(`${g.resource}:${g.action}`)!, scope: g.scope }));
  return toPublic(
    await prisma.role.update({
      where: { id },
      data: { role_permissions: { deleteMany: {}, create: rows } },
      select: ROLE_SELECT,
    })
  );
};
