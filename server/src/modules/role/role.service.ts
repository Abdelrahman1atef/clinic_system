import type { Prisma } from '@prisma/client';
import { conflict, notFound, validationError } from '../../shared/errors';
import { pick } from '../../shared/validation';
import { logEvent } from '../../shared/log/events';
import * as roleRepository from './role.repository';
import { isReservedGrant, roleMayHold, type Grant } from '../permission/permission.constants';

const CREATE_FIELDS = ['name', 'slug', 'description'] as const;
const UPDATE_FIELDS = ['name', 'slug', 'description'] as const;

/** Custom roles are always created inside the caller's organisation (tenant isolation). */
export const createRole = async (body: Record<string, unknown>, organization_id: string) => {
  const data = pick(body, CREATE_FIELDS) as Prisma.RoleUncheckedCreateInput;
  if (await roleRepository.findBySlug(organization_id, data.slug)) throw conflict('errors.conflict');
  const sourceId = typeof body.copy_from_role_id === 'string' ? body.copy_from_role_id : null;
  const grants = sourceId ? await roleRepository.findGrantRows(sourceId, organization_id) : null;
  if (sourceId && !grants) throw notFound('errors.role_not_found');
  // MVP v1.29 §6 rule 26 (audit AUD-19): copying a role never carries the Owner-only grants.
  const copied = (grants ?? []).filter((g) => !isReservedGrant(g.resource, g.action)).map(({ permission_id, scope }) => ({ permission_id, scope }));
  const role = await roleRepository.create({ ...data, organization_id }, copied);
  logEvent('role.changed', { role_id: role.id, change: 'created' });
  return role;
};

export const listRoles = (organization_id: string) => roleRepository.findMany(organization_id);

export const getRole = async (id: string, organization_id: string) => {
  const role = await roleRepository.findById(id, organization_id);
  if (!role) throw notFound('errors.role_not_found');
  return role;
};

/** Spec §6 rule 2: system roles keep their identity; only their description/name may change. */
export const updateRole = async (id: string, body: Record<string, unknown>, organization_id: string) => {
  const existing = await getRole(id, organization_id);
  const data = pick(body, UPDATE_FIELDS) as Prisma.RoleUncheckedUpdateInput;
  if (existing.is_system && typeof data.slug === 'string' && data.slug !== existing.slug) {
    throw conflict('errors.system_role_locked');
  }
  const role = await roleRepository.update(id, data);
  logEvent('role.changed', { role_id: id, change: 'updated' });
  return role;
};

/** Spec §6 rule 2 + FR-014: never delete a system role or a role somebody still holds. */
export const deleteRole = async (id: string, organization_id: string) => {
  const existing = await getRole(id, organization_id);
  if (existing.is_system) throw conflict('errors.system_role_locked');
  if (existing.user_count > 0) throw conflict('errors.role_in_use');
  const result = await roleRepository.remove(id);
  logEvent('role.changed', { role_id: id, change: 'deleted' });
  return result;
};

/** PUT /roles/:id/permissions — replaces the grant set; the owner role is immutable (research R7). */
export const setPermissions = async (id: string, grants: Array<Partial<Grant>>, organization_id: string) => {
  const existing = await getRole(id, organization_id);
  if (existing.slug === 'owner') throw conflict('errors.owner_role_locked');
  // MVP v1.29 §6 rule 26 (audit AUD-19): Subscription and Support Access grants belong to the owner role only.
  // Audit SEC-02 / G8: nor may a custom role carry organization:write, domains:write or audit_logs:read (the Admin role keeps audit_logs:read).
  if (grants.some((g) => typeof g.resource === 'string' && typeof g.action === 'string' && !roleMayHold(existing.slug, g.resource, g.action))) {
    throw validationError([{ field: 'permissions', key: 'errors.owner_only_grant' }]);
  }
  // MVP v1.58 s20 (owner decision 2026-10-30 #8): the financial approval of an additional cost is never the system Doctor's or Receptionist's.
  if ((existing.slug === 'doctor' || existing.slug === 'receptionist') && existing.is_system
    && grants.some((g) => g.resource === 'additional_costs' && g.action === 'approve')) {
    throw validationError([{ field: 'permissions', key: 'errors.approve_not_for_role' }]);
  }
  const unique = new Map<string, Grant>();
  for (const g of grants) {
    const grant: Grant = { resource: g.resource as string, action: g.action as string, scope: g.scope ?? 'all' };
    unique.set(`${grant.resource}:${grant.action}`, grant);
  }
  const result = await roleRepository.replacePermissions(id, [...unique.values()]);
  logEvent('role.changed', { role_id: id, change: 'permissions_updated' });
  return result;
};
