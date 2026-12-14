import { organizationsForJob } from '../../shared/jobs';
import type { PermissionScope, Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { bypassDb } from '../../config/db-bypass';

export interface EffectiveGrant {
  resource: string;
  action: string;
  scope: PermissionScope;
  /** The slug of the role the grant comes from (MVP v1.29 §6 rule 26: Owner-only grants count only on the owner role). */
  role_slug: string;
}

export const findAll = () => prisma.permission.findMany({ orderBy: [{ resource: 'asc' }, { action: 'asc' }] });

export const countCatalogue = () => prisma.permission.count();

// B4 (audit SEC-07): the catalogue is global (no organisation) and the application role may only READ it - the boot sync that
// keeps it in step with config/permissions.ts runs as the bypass role.
export const upsertCatalogue = (entries: ReadonlyArray<{ resource: string; action: string }>) =>
  bypassDb.$transaction(async (tx) => {
    const rows = [];
    for (const e of entries) {
      rows.push(
        await tx.permission.upsert({
          where: { resource_action: { resource: e.resource, action: e.action } },
          update: {},
          create: { resource: e.resource, action: e.action },
        })
      );
    }
    return rows;
  });

/** Active user → roles → grants. Returns null when the user is missing or not active. */
export const findEffectiveGrants = async (userId: string, tx?: Prisma.TransactionClient): Promise<{
  organization_id: string; staffChatEnabled: boolean; grants: EffectiveGrant[];
} | null> => {
  const user = await (tx ?? prisma).user.findUnique({
    where: { id: userId },
    select: {
      status: true,
      organization_id: true,
      staff_chat_enabled: true,
      organization: { select: { staff_chat_enabled: true } },
      user_roles: {
        select: {
          role: {
            select: {
              slug: true,
              role_permissions: { select: { scope: true, permission: { select: { resource: true, action: true } } } },
            },
          },
        },
      },
    },
  });
  if (!user || user.status !== 'active') return null;
  return {
    organization_id: user.organization_id,
    staffChatEnabled: user.staff_chat_enabled && user.organization.staff_chat_enabled,
    grants: user.user_roles.flatMap((ur) =>
      ur.role.role_permissions.map((rp) => ({ resource: rp.permission.resource, action: rp.permission.action, scope: rp.scope, role_slug: ur.role.slug }))
    ),
  };
};

/**
 * 023 (MVP v1.18 §13 rule 23 (c)): the active users of an organisation who hold `resource:action` through any of their
 * roles (any scope), with their branch.
 */
export const findActiveHolders = (organization_id: string, resource: string, action: string) =>
  prisma.user.findMany({
    where: { organization_id, status: 'active', user_roles: { some: { role: { role_permissions: { some: { permission: { resource, action } } } } } } },
    select: { id: true, branch_id: true },
    orderBy: { created_at: 'asc' },
  });

export const findRoleSlugsOfUser = async (userId: string) =>
  (await prisma.userRole.findMany({ where: { user_id: userId }, select: { role: { select: { slug: true } } } })).map((r) => r.role.slug);

export const findOrganizationIds = async () => (await organizationsForJob({ select: { id: true } })).map((o) => o.id);

/** Creates a system role with its grants; returns the existing role when the slug is already there. */
export const createSystemRole = async (
  organization_id: string,
  role: { slug: string; name: string; description: string },
  grants: ReadonlyArray<{ resource: string; action: string; scope: PermissionScope }>
) => {
  const existing = await prisma.role.findUnique({ where: { organization_id_slug: { organization_id, slug: role.slug } } });
  if (existing) return existing;
  const permissions = await prisma.permission.findMany({ select: { id: true, resource: true, action: true } });
  const idOf = new Map(permissions.map((p) => [`${p.resource}:${p.action}`, p.id]));
  return prisma.role.create({
    data: {
      organization_id,
      slug: role.slug,
      name: role.name,
      description: role.description,
      is_system: true,
      role_permissions: {
        create: grants
          .filter((g) => idOf.has(`${g.resource}:${g.action}`))
          .map((g) => ({ permission_id: idOf.get(`${g.resource}:${g.action}`)!, scope: g.scope })),
      },
    },
  });
};

/** Owner grants are re-synchronised so a newly catalogued pair reaches owners without a data migration. */
export const syncOwnerGrants = async (organization_id: string) => {
  const owner = await prisma.role.findUnique({ where: { organization_id_slug: { organization_id, slug: 'owner' } }, select: { id: true } });
  if (!owner) return;
  const permissions = await prisma.permission.findMany({
    where: { NOT: { resource: 'staff_chat', action: { in: ['read', 'send'] } } },
    select: { id: true },
  });
  await prisma.$transaction(async (tx) => {
    for (const p of permissions) {
      await tx.rolePermission.upsert({
        where: { role_id_permission_id: { role_id: owner.id, permission_id: p.id } },
        update: { scope: 'all' },
        create: { role_id: owner.id, permission_id: p.id, scope: 'all' },
      });
    }
  });
};
