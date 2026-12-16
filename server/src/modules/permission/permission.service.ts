import type { Prisma } from '@prisma/client';
import { runAsOrganization } from '../../shared/request-context';
import { forbidden } from '../../shared/errors';
import { seedOrganization } from '../clinical-catalog/clinical-catalog.service';
import * as communicationService from '../communication/communication.service';
import * as textSuggestionService from '../text-suggestion/text-suggestion.service';
import * as channelService from '../channel/channel.service';
import { DEFAULT_ROLE_GRANTS, PERMISSION_CATALOGUE, SCOPE_RANK, SYSTEM_ROLES, permissionKey, roleMayHold } from './permission.constants';
import type { PermissionScope } from './permission.constants';
import * as permissionRepository from './permission.repository';
import * as entitlementService from '../entitlement/entitlement.service';
import type { Entitlements } from '../entitlement/entitlement.service';
import { seedRegistry } from '../specialty/specialty.seed';
import * as specialtyService from '../specialty/specialty.service';
import { READ_ACTIONS, moduleOf } from '../../config/modules';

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
const loadGrants = async (userId: string, tx?: Prisma.TransactionClient) => {
  const found = await permissionRepository.findEffectiveGrants(userId, tx);
  if (!found) return null;
  const best = new Map<string, EffectivePermission>();
  for (const g of found.grants) {
    // MVP v1.29 §6 rule 26 (audit AUD-19): an Owner-only grant counts only when it comes from the owner role.
    // Audit SEC-02 / G8: Owner-only pairs (organization:write, domains:write) and the system-role-only audit_logs:read count only from the roles that may hold them.
    if (!roleMayHold(g.role_slug, g.resource, g.action)) continue;
    const key = permissionKey(g.resource, g.action);
    const current = best.get(key);
    if (!current || SCOPE_RANK[g.scope] > SCOPE_RANK[current.scope]) best.set(key, { resource: g.resource, action: g.action, scope: g.scope });
  }
  if (found.staffChatEnabled) {
    for (const action of ['read', 'send']) {
      best.set(permissionKey('staff_chat', action), { resource: 'staff_chat', action, scope: 'all' });
    }
  }
  return { organizationId: found.organization_id, all: [...best.values()] };
};

/** 028 (§6 rule 23, P33): a pair of a non-entitled tool module is removed; of a record module only read actions stay. */
const entitled = (p: EffectivePermission, ent: Entitlements): boolean => {
  const module = moduleOf(p.resource, p.action);
  if (!module || ent.modules.includes(module)) return true;
  return ent.readOnlyModules.includes(module) && READ_ACTIONS.includes(p.action);
};

export interface EffectiveOptions {
  /** Skip the entitlement narrowing — only for a route flagged `allowWhenModuleOff` (the single-patient export). */
  ignoreEntitlements?: boolean;
}

/**
 * Collapses the grants of all roles the user holds to one entry per pair with the most permissive
 * scope, narrowed by the organisation's entitlements (028). Returns null when the user no longer exists or is not
 * active (the middleware answers 401).
 */
export const effectivePermissions = async (userId: string, options: EffectiveOptions = {}): Promise<EffectivePermission[] | null> => {
  const loaded = await loadGrants(userId);
  if (!loaded) return null;
  if (options.ignoreEntitlements) return loaded.all;
  const ent = await entitlementService.resolve(loaded.organizationId);
  return loaded.all.filter((p) => entitled(p, ent));
};

/** Recheck role grants through the locked transaction using the request's entitlement snapshot. */
export const effectivePermissionsInTransaction = async (tx: Prisma.TransactionClient, userId: string, entitlements: Entitlements) => {
  const loaded = await loadGrants(userId, tx);
  return loaded?.all.filter((grant) => entitled(grant, entitlements)) ?? [];
};

/** True when the role grants the pair but the organisation's entitlements remove it — the gate answers `module_not_entitled`. */
export const grantedButNotEntitled = async (userId: string, resource: string, action: string): Promise<boolean> => {
  const loaded = await loadGrants(userId);
  return !!loaded?.all.some((p) => p.resource === resource && p.action === action);
};

/**
 * Why the organisation's entitlements removed a pair the roles grant — `null` when they did not remove it (or the roles never
 * granted it, which is `forbidden`, not an entitlement refusal).
 *
 * #115: the gate used to answer every one of these with the same sentence, "not included in your clinic plan", and a clinic whose
 * plan does list the module had nowhere to go: the missing piece is its specialty, and only the operator can assign that. The
 * resolution already keeps the reason per module (`Entitlements.sources`), so the gate can name the one that applies.
 */
export type WithheldReason = 'plan' | 'specialty' | 'override' | 'flag' | null;

export const withheldReason = async (userId: string, resource: string, action: string): Promise<WithheldReason> => {
  const loaded = await loadGrants(userId);
  if (!loaded?.all.some((p) => p.resource === resource && p.action === action)) return null;
  const ent = await entitlementService.resolve(loaded.organizationId);
  const module = moduleOf(resource, action);
  if (!module || ent.modules.includes(module)) return null;
  const source = ent.sources[module];
  if (!source) return 'plan';
  // The order is the rule, because the sentence a clinic reads decides its next step:
  //  - a live override beats the plan and the flag (`compute`: `if (override) return override.enabled && specialtyOk`), so an
  //    override that is off is the whole answer, and an override that is on means the plan is not consulted at all - telling a
  //    clinic its plan lacks a module its own override grants would be false, and the specialty is then the only blocker left;
  //  - with no override, a plan that does not carry the module is the blocker, and a specialty it would still be refused for is
  //    not the next step;
  //  - only a module the plan carries (or an override grants) can be stopped by the specialty.
  if (source.override === 'off') return 'override';
  if (!source.override && !source.plan) return 'plan';
  if (!source.specialty) return 'specialty';
  if (source.flag === false) return 'flag';
  return 'plan';
};

/**
 * #47: the effective pairs *and* the ones the roles grant that the organisation's entitlements remove. The client needs the
 * difference to say why a control is off - "not included in your plan" - instead of the control simply not being there, which
 * reads as a broken screen. One load of the grants answers both, so a login does not pay for two.
 */
export const effectiveAndWithheld = async (
  userId: string,
): Promise<{ effective: EffectivePermission[]; withheld: EffectivePermission[] }> => {
  const loaded = await loadGrants(userId);
  if (!loaded) return { effective: [], withheld: [] };
  const ent = await entitlementService.resolve(loaded.organizationId);
  return {
    effective: loaded.all.filter((p) => entitled(p, ent)),
    withheld: loaded.all.filter((p) => !entitled(p, ent)),
  };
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

/**
 * Spec §6 rule 26 (MVP v1.29, project audit AUD-18): an Owner's e-mail, password, status, deletion and second factor are
 * changed only by an Owner — an Admin who could set them could sign in as the Owner. Current roles from the database,
 * not the token (as for the owner role itself, `user.service resolveRoles`).
 */
export const assertMayChangeOwnerAccount = async (actorId: string, targetId: string, targetSlugs?: readonly string[]) => {
  const slugs = targetSlugs ?? (await rolesOfUser(targetId));
  if (!slugs.includes('owner')) return;
  if ((await rolesOfUser(actorId)).includes('owner')) return;
  throw forbidden('errors.owner_account_restricted');
};

/** 023 (rule 23 (c)): the active users of the organisation holding a grant (any scope) — e.g. who gets the daily summary. */
export const holdersOf = (organization_id: string, resource: string, action: string): Promise<{ id: string; branch_id: string }[]> =>
  permissionRepository.findActiveHolders(organization_id, resource, action);

/** Research R6/007 booking-override rule: "Owner or Admin" — shared by appointments and treatment plans. */
const APPROVER_ROLES = ['owner', 'admin'];
export const isApprover = async (userId: string): Promise<boolean> =>
  (await rolesOfUser(userId)).some((r) => APPROVER_ROLES.includes(r));

/**
 * Spec §6 rule 1: every organisation owns the six system roles with their §20 grants (idempotent). A role takes only
 * grants whose permission rows exist and is never topped up later (an Owner may have narrowed it), so the catalogue
 * is written first when it is incomplete — a clinic created before the API's first start (bootstrap, demo-clinic on a
 * fresh database) otherwise got near-empty roles for good.
 */
export const provisionDefaultRoles = async (organization_id: string) => {
  if ((await permissionRepository.countCatalogue()) < PERMISSION_CATALOGUE.length) await syncCatalogue();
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
  // 028: the global specialty registry (insert-only by slug, so the operator's edits stay).
  await seedRegistry();
  for (const id of await permissionRepository.findOrganizationIds()) {
    // 028: each organisation's roles, catalogue and templates are written under its own policies.
    await runAsOrganization(id, async () => {
      await provisionDefaultRoles(id);
      await seedOrganization(id);
      await communicationService.seedOrganization(id);
      // 040 (MVP v1.36 §3 S8): the starter suggestions, for clinics created before 040 too (insert-only).
      await textSuggestionService.seedOrganization(id);
      await channelService.promoteEnvChannels(id);
      // 038 (§27.1 DM3): specialty modules' starter content for the specialties the clinic holds (insert-only).
      await specialtyService.seedHeldSpecialties(id);
    });
  }
};
