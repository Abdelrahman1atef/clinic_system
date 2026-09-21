import type { Prisma } from '@prisma/client';
import { conflict, notFound } from '../../shared/errors';
import { pick } from '../../shared/validation';
import * as roleRepository from './role.repository';

const CREATE_FIELDS = ['organization_id', 'name', 'slug', 'description'] as const;
const UPDATE_FIELDS = ['name', 'slug', 'description'] as const;

export const createRole = (body: Record<string, unknown>) =>
  roleRepository.create(pick(body, CREATE_FIELDS) as Prisma.RoleUncheckedCreateInput);

export const listRoles = (organization_id?: string) => roleRepository.findMany(organization_id);

export const getRole = async (id: string) => {
  const role = await roleRepository.findById(id);
  if (!role) throw notFound('errors.role_not_found');
  return role;
};

/** Spec §6 rule 2: system roles keep their identity; only their description/name may change. */
export const updateRole = async (id: string, body: Record<string, unknown>) => {
  const existing = await getRole(id);
  const data = pick(body, UPDATE_FIELDS) as Prisma.RoleUncheckedUpdateInput;
  if (existing.is_system && typeof data.slug === 'string' && data.slug !== existing.slug) {
    throw conflict('errors.system_role_locked');
  }
  return roleRepository.update(id, data);
};

export const deleteRole = async (id: string) => {
  const existing = await getRole(id);
  if (existing.is_system) throw conflict('errors.system_role_locked');
  return roleRepository.remove(id);
};
