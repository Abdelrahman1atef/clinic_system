import { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { USER_PUBLIC_SELECT } from './user.constants';

type UserRow = Prisma.UserGetPayload<{ select: typeof USER_PUBLIC_SELECT }>;

/** Flattens the join rows into `roles: [{ id, name, slug }]` (contracts/endpoints.md). */
export const toPublic = ({ user_roles, ...user }: UserRow) => ({ ...user, roles: user_roles.map((ur) => ur.role) });

export const create = async (data: Prisma.UserUncheckedCreateInput, role_ids: string[]) =>
  toPublic(
    await prisma.user.create({
      data: { ...data, user_roles: { create: role_ids.map((role_id) => ({ role_id })) } },
      select: USER_PUBLIC_SELECT,
    })
  );

export const findMany = async (organization_id: string) =>
  (await prisma.user.findMany({ where: { organization_id }, select: USER_PUBLIC_SELECT, orderBy: { created_at: 'asc' } })).map(toPublic);

export const findById = async (id: string, organization_id?: string) => {
  const user = await prisma.user.findFirst({ where: { id, ...(organization_id ? { organization_id } : {}) }, select: USER_PUBLIC_SELECT });
  return user ? toPublic(user) : null;
};

export const findByEmail = (email: string) => prisma.user.findUnique({ where: { email }, select: { id: true } });

/** MVP v1.6 §6 rule 9 — the raw stored preferences (cleaned by the service). */
export const findPreferences = async (id: string) =>
  (await prisma.user.findUnique({ where: { id }, select: { preferences: true } }))?.preferences ?? null;

/** 021 US17: what the alert sources need to know about the caller — a provider? the organisation's time zone. */
export const findAlertProfile = (id: string) =>
  prisma.user.findUnique({ where: { id }, select: { is_provider: true, organization: { select: { timezone: true } } } });

export const setPreferences = async (id: string, preferences: Prisma.InputJsonObject) =>
  (await prisma.user.update({ where: { id }, data: { preferences }, select: { preferences: true } })).preferences;

export const update = async (id: string, data: Prisma.UserUncheckedUpdateInput) =>
  toPublic(await prisma.user.update({ where: { id }, data, select: USER_PUBLIC_SELECT }));

export const softDelete = async (id: string) =>
  toPublic(await prisma.user.update({ where: { id }, data: { status: 'inactive' }, select: USER_PUBLIC_SELECT }));

/** Replaces the whole role set atomically. */
export const setRoles = async (id: string, role_ids: string[]) =>
  toPublic(
    await prisma.user.update({
      where: { id },
      data: { user_roles: { deleteMany: {}, create: role_ids.map((role_id) => ({ role_id })) } },
      select: USER_PUBLIC_SELECT,
    })
  );

/** Roles of one organisation matching the given ids (to reject foreign ids). */
export const findRolesInOrganization = (organization_id: string, role_ids: string[]) =>
  prisma.role.findMany({ where: { organization_id, id: { in: role_ids } }, select: { id: true, slug: true } });

/** Active users of the organisation holding the `owner` role (spec §6 rule 3 safety rail). */
export const countActiveOwners = (organization_id: string, excludeUserId?: string) =>
  prisma.user.count({
    where: {
      organization_id,
      status: 'active',
      ...(excludeUserId ? { id: { not: excludeUserId } } : {}),
      user_roles: { some: { role: { slug: 'owner' } } },
    },
  });
