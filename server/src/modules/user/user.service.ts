import bcrypt from 'bcryptjs';
import type { Prisma } from '@prisma/client';
import { conflict, forbidden, notFound, validationError } from '../../shared/errors';
import { pick } from '../../shared/validation';
import * as userRepository from './user.repository';
import {
  USER_CREATE_FIELDS, USER_UPDATABLE_FIELDS, cleanPreferences, isPreferenceKey, samePreferenceValue, type Preferences, type PreferenceValue,
} from './user.constants';
import * as permissionService from '../permission/permission.service';
import * as auditService from '../audit/audit.service';
import { nowInZone } from '../../shared/time';
import { buildAlerts } from './user.alerts';

const HASH_ROUNDS = 10;

/** Who is performing the change — needed for the owner safety rails (research R7). */
export interface Actor {
  id: string;
  organization_id: string;
}

const roleIdsError = () => validationError([{ field: 'role_ids', key: 'validation.invalid_value' }]);

/**
 * Spec §6 rules 3–5: every role must belong to the actor's organisation and only an owner may hand
 * out (or take away) the `owner` role.
 */
const resolveRoles = async (actor: Actor, role_ids: string[], previousSlugs: string[] = []) => {
  const roles = await userRepository.findRolesInOrganization(actor.organization_id, role_ids);
  if (roles.length !== new Set(role_ids).size) throw roleIdsError();
  const nextSlugs = roles.map((r) => r.slug);
  const ownerChanged = nextSlugs.includes('owner') !== previousSlugs.includes('owner');
  // Current roles from the database, not the token — an owner demoted after sign-in must not keep the power.
  if (ownerChanged && !(await permissionService.rolesOfUser(actor.id)).includes('owner')) {
    throw forbidden('errors.owner_role_restricted');
  }
  return roles;
};

/** The organisation must keep at least one *other* active owner before this user loses `owner`. */
const assertNotLastOwner = async (actor: Actor, userId: string) => {
  if ((await userRepository.countActiveOwners(actor.organization_id, userId)) === 0) throw conflict('errors.last_owner');
};

export const createUser = async (body: Record<string, unknown>, actor: Actor) => {
  const data = pick(body, USER_CREATE_FIELDS) as Prisma.UserUncheckedCreateInput;
  // Tenant isolation: users are always created inside the actor's organisation.
  data.organization_id = actor.organization_id;
  if (await userRepository.findByEmail(data.email)) throw conflict('errors.email_taken');
  const role_ids = body.role_ids as string[];
  await resolveRoles(actor, role_ids);
  const password_hash = await bcrypt.hash(String(body.password), HASH_ROUNDS);
  return userRepository.create({ ...data, password_hash }, [...new Set(role_ids)]);
};

export const listUsers = (organization_id: string) => userRepository.findMany(organization_id);

export const getUser = async (id: string, organization_id?: string) => {
  const user = await userRepository.findById(id, organization_id);
  if (!user) throw notFound('errors.user_not_found');
  return user;
};

export const updateUser = async (id: string, body: Record<string, unknown>, actor: Actor) => {
  const existing = await getUser(id, actor.organization_id);
  const data = pick(body, USER_UPDATABLE_FIELDS) as Prisma.UserUncheckedUpdateInput;
  if (typeof data.email === 'string' && data.email !== existing.email) {
    if (await userRepository.findByEmail(data.email)) throw conflict('errors.email_taken');
  }
  if (typeof body.password === 'string' && body.password.length > 0) {
    data.password_hash = await bcrypt.hash(body.password, HASH_ROUNDS);
  }
  const deactivating = data.status !== undefined && data.status !== 'active' && existing.status === 'active';
  if (deactivating && existing.roles.some((r) => r.slug === 'owner')) await assertNotLastOwner(actor, id);
  return userRepository.update(id, data);
};

export const deleteUser = async (id: string, actor: Actor) => {
  const existing = await getUser(id, actor.organization_id);
  if (existing.status === 'active' && existing.roles.some((r) => r.slug === 'owner')) await assertNotLastOwner(actor, id);
  return userRepository.softDelete(id);
};

/** PUT /users/:id/roles — replaces the whole role set (spec §6 rule 3: never empty). */
export const assignRoles = async (id: string, role_ids: string[], actor: Actor) => {
  const existing = await getUser(id, actor.organization_id);
  const previousSlugs = existing.roles.map((r) => r.slug);
  const roles = await resolveRoles(actor, role_ids, previousSlugs);
  const losesOwner = previousSlugs.includes('owner') && !roles.some((r) => r.slug === 'owner');
  if (losesOwner && existing.status === 'active') await assertNotLastOwner(actor, id);
  return userRepository.setRoles(id, [...new Set(role_ids)]);
};

/** The signed-in user, as the self-service preferences routes see them (MVP v1.6 §6 rule 9). */
export interface SelfActor extends Actor {
  branch_id: string;
}

export interface RequestContext {
  ip_address?: string | null;
  user_agent?: string | null;
}

export const getPreferences = async (actor: SelfActor): Promise<Preferences> =>
  cleanPreferences(await userRepository.findPreferences(actor.id));

/**
 * Merges a validated partial object into the caller's preferences (`null` removes a key) and records one audit
 * entry per request that changed something. The audit middleware cannot do it: it resolves ids from the URL
 * before authentication, so it never knows who `me` is (014 research R4).
 */
export const updatePreferences = async (actor: SelfActor, patch: Record<string, unknown>, ctx: RequestContext = {}): Promise<Preferences> => {
  const before = cleanPreferences(await userRepository.findPreferences(actor.id));
  const next: Record<string, PreferenceValue> = { ...before };
  for (const [key, value] of Object.entries(patch)) {
    if (!isPreferenceKey(key)) continue; // unreachable behind validatePreferences
    if (value === null) delete next[key];
    else next[key] = value as PreferenceValue;
  }
  const after = cleanPreferences(await userRepository.setPreferences(actor.id, next));

  const changes: Record<string, { before: unknown; after: unknown }> = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)]) as Set<keyof Preferences>) {
    if (!samePreferenceValue(before[key], after[key])) changes[`preferences.${key}`] = { before: before[key] ?? null, after: after[key] ?? null };
  }
  if (Object.keys(changes).length > 0) {
    await auditService.record({
      organization_id: actor.organization_id,
      branch_id: actor.branch_id,
      user_id: actor.id,
      action: 'update',
      entity_type: 'user',
      entity_id: actor.id,
      description: auditService.describe('update', 'user', actor.id),
      changes,
      ip_address: ctx.ip_address ?? null,
      user_agent: ctx.user_agent ?? null,
    });
  }
  return after;
};

/**
 * 021 US17 (MVP v1.16 §6 rule 12): the caller's alerts — self-service, worked out by the registered sources from the
 * caller's own grants and scopes, the organisation's calendar day and whether they are a provider. Nothing is stored.
 */
export const alertsFor = async (actor: SelfActor) => {
  const [profile, grants] = await Promise.all([userRepository.findAlertProfile(actor.id), permissionService.effectivePermissions(actor.id)]);
  if (!profile) throw notFound('errors.user_not_found');
  const effective = grants ?? [];
  return buildAlerts({
    id: actor.id,
    organization_id: actor.organization_id,
    branch_id: actor.branch_id,
    is_provider: profile.is_provider,
    permissions: new Set(permissionService.permissionKeys(effective)),
    scopes: permissionService.permissionScopes(effective),
    today: nowInZone(profile.organization.timezone).date,
  });
};
