import { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { imageUrl } from '../../shared/images';
import { USER_PUBLIC_SELECT } from './user.constants';
import * as identityRepository from '../identity/identity.repository';

type UserRow = Prisma.UserGetPayload<{ select: typeof USER_PUBLIC_SELECT }>;

/** 021 US18: where a user's photo is read (any signed-in member), or `null` without one. */
export const avatarUrl = (user: { id: string; avatar: string | null }) => imageUrl(`/users/${user.id}/avatar`, user.avatar);

/**
 * Flattens the join rows into `roles: [{ id, name, slug }]` (contracts/endpoints.md). 021: `avatar` stays the stored key
 * (the audit diff of a replacement shows it); `avatar_url` is where the photo is read.
 */
/** 035: the person's id stays on the server (it would tell a clinic that the person belongs to another clinic). */
export const toPublic = ({ user_roles, identity_id: _person, branches, ...user }: UserRow) => ({
  ...user, avatar_url: avatarUrl(user), roles: user_roles.map((ur) => ur.role),
  // 047 (MVP v1.45 §6 rule 35): the branches the member works in — the default always among them.
  branch_ids: [...new Set([user.branch_id, ...branches.map((b) => b.branch_id)])],
  // 064 (owner 2026-12-30): the staff code the member carries in each branch — one code per branch, `null` where none is set.
  staff_codes: branches.map((b) => ({ branch_id: b.branch_id, code: b.staff_code })),
});

/** 035 (§6 rule 31): the second factor is the person's — `mfa_enrolled_at` is read from the identity. */
const presentAll = async (rows: UserRow[]) => {
  const states = await identityRepository.enrolmentOf([...new Set(rows.map((r) => r.identity_id))]);
  return rows.map((row) => toPublic({ ...row, mfa_enrolled_at: states.get(row.identity_id) ?? null }));
};

const present = async (row: UserRow) => (await presentAll([row]))[0];

export const create = async (data: Prisma.UserUncheckedCreateInput, role_ids: string[]) =>
  present(
    await prisma.user.create({
      data: {
        ...data,
        // 064 (owner 2026-12-30): a person is never left without a sign-in name, including the ones no staff screen creates
        // (the console's first Owner, the CLI, seeds). A row without one could sign in by address only, and would show an
        // empty name in the list — the name is what identifies a person now.
        ...(data.username && String(data.username).trim() ? {} : { username: await identityRepository.freeSignInName(data.email ?? null) }),
        user_roles: { create: role_ids.map((role_id) => ({ role_id })) },
      },
      select: USER_PUBLIC_SELECT,
    })
  );

export const findMany = async (organization_id: string) =>
  presentAll(await prisma.user.findMany({ where: { organization_id }, select: USER_PUBLIC_SELECT, orderBy: { created_at: 'asc' } }));

export const findById = async (id: string, organization_id: string) => {
  const user = await prisma.user.findFirst({ where: { id, organization_id }, select: USER_PUBLIC_SELECT });
  return user ? present(user) : null;
};

/** MVP v1.29 §6 rule 26 (audit AUD-04): the e-mail is taken whatever its case. */
/** 035 (§6 rule 28): a staff e-mail is unique within one clinic — the look-up names the organisation (not only RLS). */
export const findByEmail = (organization_id: string, email: string) =>
  prisma.user.findFirst({ where: { organization_id, email: { equals: email.trim(), mode: 'insensitive' } }, select: { id: true } });

/** 064: another member of the clinic already answering to this sign-in name (a name is unique inside the clinic too). */
export const findUsernameHolder = (organization_id: string, username: string, excludeUserId?: string) =>
  prisma.user.findFirst({
    where: { organization_id, username: username.trim().toLowerCase(), ...(excludeUserId ? { id: { not: excludeUserId } } : {}) },
    select: { id: true },
  });

/** 064: a write refused by the unique index on lower(username) — two saves racing past the check above. */
export const isUsernameClash = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002' && JSON.stringify(error.meta ?? {}).includes('username');

/** 064: a write refused by the unique index on (branch_id, lower(staff_code)). */
export const isStaffCodeClash = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002' && JSON.stringify(error.meta ?? {}).includes('staff_code');

/** 064: who else in this branch already carries this staff code, if anyone. */
export const findStaffCodeHolder = (branch_id: string, staff_code: string) =>
  prisma.userBranch.findFirst({ where: { branch_id, staff_code: { equals: staff_code.trim(), mode: 'insensitive' } }, select: { user_id: true } });

/** 031: the clinic's name and language — an invitation e-mail is written in them. */
export const findOrganizationBrief = (organization_id: string) =>
  prisma.organization.findUnique({ where: { id: organization_id }, select: { id: true, name: true, name_ar: true, locale: true } });

/** MVP v1.6 §6 rule 9 — the raw stored preferences (cleaned by the service). */
export const findPreferences = async (id: string) =>
  (await prisma.user.findUnique({ where: { id }, select: { preferences: true } }))?.preferences ?? null;

/** 021 US17: what the alert sources need to know about the caller — a provider? the organisation's time zone. */
export const findAlertProfile = (id: string) =>
  prisma.user.findUnique({ where: { id }, select: { is_provider: true, organization: { select: { timezone: true } } } });

export const setPreferences = async (id: string, preferences: Prisma.InputJsonObject) =>
  (await prisma.user.update({ where: { id }, data: { preferences }, select: { preferences: true } })).preferences;

export const update = async (id: string, data: Prisma.UserUncheckedUpdateInput) =>
  present(await prisma.user.update({ where: { id }, data, select: USER_PUBLIC_SELECT }));

export const softDelete = async (id: string) =>
  present(await prisma.user.update({ where: { id }, data: { status: 'inactive' }, select: USER_PUBLIC_SELECT }));

/** Replaces the whole role set atomically. */
export const setRoles = async (id: string, role_ids: string[]) =>
  present(
    await prisma.user.update({
      where: { id },
      data: { user_roles: { deleteMany: {}, create: role_ids.map((role_id) => ({ role_id })) } },
      select: USER_PUBLIC_SELECT,
    })
  );

/**
 * 021 US18: a write refused by the hand-written partial unique index `(organization_id, employee_number)` (two saves
 * racing past the service's check) — Prisma reports it as P2002 naming the index or its columns.
 */
export const isEmployeeNumberClash = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002' && JSON.stringify(error.meta ?? {}).includes('employee_number');

/** 021 US18 (MVP v1.16 §6 rule 13): another user of the organisation holding this employee number, if any. */
export const findEmployeeNumberHolder = (organization_id: string, employee_number: string, excludeUserId?: string) =>
  prisma.user.findFirst({
    where: { organization_id, employee_number, ...(excludeUserId ? { id: { not: excludeUserId } } : {}) },
    select: { id: true },
  });

/** 021 US18: the room, when it belongs to the branch (a default room must be a room of the user's branch). */
export const findRoomOfBranch = (room_id: string, branch_id: string) => prisma.room.findFirst({ where: { id: room_id, branch_id }, select: { id: true } });

/** 021 US18: the stored photo key of a user of the organisation (`undefined` when there is no such user). */
export const findAvatar = async (id: string, organization_id: string) => {
  const user = await prisma.user.findFirst({ where: { id, organization_id }, select: { avatar: true } });
  return user ? user.avatar : undefined;
};

/** 028: the stored size of the user's photo (counted in the plan's storage limit). */
export const findAvatarBytes = async (id: string, organization_id: string) =>
  (await prisma.user.findFirst({ where: { id, organization_id }, select: { avatar_bytes: true } }))?.avatar_bytes ?? null;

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
