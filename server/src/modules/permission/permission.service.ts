import { runAsOrganization } from '../../shared/request-context';
import { seedOrganization } from '../clinical-catalog/clinical-catalog.service';
import * as communicationService from '../communication/communication.service';
import * as channelService from '../channel/channel.service';
import { DEFAULT_ROLE_GRANTS, PERMISSION_CATALOGUE, SCOPE_RANK, SYSTEM_ROLES, permissionKey } from './permission.constants';
import type { PermissionScope } from './permission.constants';
import * as permissionRepository from './permission.repository';

export interface EffectivePermission {
  resource: string;
  action: string;
  scope: PermissionScope;
}

/** Upserts every catalogue pair (idempotent). Run at boot and by the seed. */
export const syncCatalogue = () => permissionRepository.upsertCatalogue(PERMISSION_CATALOGUE);

/** Catalogue grouped by resource with database ids and allowed qualifiers (GET /permissions). */
export const listCatalogue = async () => {
  const rows = await permissionRepository.findAll();
  const idOf = new Map(rows.map((r) => [permissionKey(r.resource, r.action), r.id]));
  const groups = new Map<string, { resource: string; actions: { id: string | null; action: string; qualifiers: string[] }[] }>();
  for (const entry of PERMISSION_CATALOGUE) {
    const group = groups.get(entry.resource) ?? { resource: entry.resource, actions: [] };
    group.actions.push({
      id: idOf.get(permissionKey(entry.resource, entry.action)) ?? null,
      action: entry.action,
      qualifiers: entry.qualifiers,
    });
    groups.set(entry.resource, group);
  }
  return [...groups.values()];
};

/**
 * Collapses the grants of all roles the user holds to one entry per pair with the most permissive
 * scope. Returns null when the user no longer exists or is not active (the middleware answers 401).
 */
export const effectivePermissions = async (userId: string): Promise<EffectivePermission[] | null> => {
  const grants = await permissionRepository.findEffectiveGrants(userId);
  if (!grants) return null;
  const best = new Map<string, EffectivePermission>();
  for (const g of grants) {
    const key = permissionKey(g.resource, g.action);
    const current = best.get(key);
    if (!current || SCOPE_RANK[g.scope] > SCOPE_RANK[current.scope]) best.set(key, g);
  }
  return [...best.values()];
};

export const permissionKeys = (permissions: EffectivePermission[]) =>
  permissions.map((p) => permissionKey(p.resource, p.action)).sort();

/**
 * 013 research R6: the scope of each effective grant, keyed like `permissionKeys`. Informational for the
 * client (e.g. hide *Reopen* for an own-records grant); the API still re-resolves grants per request.
 */
export const permissionScopes = (permissions: EffectivePermission[]): Record<string, PermissionScope> =>
  Object.fromEntries(permissions.map((p) => [permissionKey(p.resource, p.action), p.scope]));

export const rolesOfUser = (userId: string) => permissionRepository.findRoleSlugsOfUser(userId);

/** 023 (rule 23 (c)): the active users of the organisation holding a grant (any scope) — e.g. who gets the daily summary. */
export const holdersOf = (organization_id: string, resource: string, action: string): Promise<{ id: string; branch_id: string }[]> =>
  permissionRepository.findActiveHolders(organization_id, resource, action);

/** Research R6/007 booking-override rule: "Owner or Admin" — shared by appointments and treatment plans. */
const APPROVER_ROLES = ['owner', 'admin'];
export const isApprover = async (userId: string): Promise<boolean> =>
  (await rolesOfUser(userId)).some((r) => APPROVER_ROLES.includes(r));

/** Spec §6 rule 1: every organisation owns the six system roles with their §20 grants (idempotent). */
export const provisionDefaultRoles = async (organization_id: string) => {
  for (const role of SYSTEM_ROLES) {
    await permissionRepository.createSystemRole(organization_id, role, DEFAULT_ROLE_GRANTS[role.slug]);
  }
  await permissionRepository.syncOwnerGrants(organization_id);
};

/**
 * Boot-time provisioning for organisations created before this feature or before a catalogue change — roles, the
 * clinical catalogue and (023 research R9) the default message templates and automation, all insert-only.
 */
export const provisionAllOrganizations = async () => {
  await syncCatalogue();
  for (const id of await permissionRepository.findOrganizationIds()) {
    // 028: each organisation's roles, catalogue and templates are written under its own policies.
    await runAsOrganization(id, async () => {
      await provisionDefaultRoles(id);
      await seedOrganization(id);
      await communicationService.seedOrganization(id);
      await channelService.promoteEnvChannels(id);
    });
  }
};
