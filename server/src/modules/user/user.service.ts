import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import type { Prisma } from '@prisma/client';
import { AppError, conflict, forbidden, notFound, validationError } from '../../shared/errors';
import { readImage, removeImage, storeImage } from '../../shared/images';
import { isStrongPassword, pick } from '../../shared/validation';
import { isWeakPassword } from '../../shared/weak-passwords';
import * as userRepository from './user.repository';
import {
  STAFF_CODE_MAX, USER_CREATE_FIELDS, USER_UPDATABLE_FIELDS, cleanPreferences, isPreferenceKey, samePreferenceValue, type Preferences, type PreferenceValue,
} from './user.constants';
import * as permissionService from '../permission/permission.service';
import * as auditService from '../audit/audit.service';
import * as authService from '../auth/auth.service';
import { env, capabilitiesOf, type DeploymentCapabilities } from '../../config/env';
import * as identityService from '../identity/identity.service';
import { assertBranchField } from '../branch/branch.service';
import { nowInZone } from '../../shared/time';
import * as limitService from '../limit/limit.service';
import * as supportSessionService from '../support-session/support-session.service';
import { buildAlerts } from './user.alerts';
import * as invitation from './user.invitation';
import { logEvent } from '../../shared/log/events';
import { runAsOrganization } from '../../shared/request-context';
import { checkMemberBranches, setMemberBranches } from '../branch/branch.service';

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

// ---- 021 US18 staff details (MVP v1.16 §6 rule 13) ------------------------------------------------------------

/** The photo is uploaded as an image only — a free-text `avatar` (a URL) is refused, never stored (research R33). */
const refuseFreeTextAvatar = (body: Record<string, unknown>) => {
  if (body.avatar !== undefined) throw new AppError(422, 'user.avatar_upload_only', [{ field: 'avatar', key: 'user.avatar_upload_only' }]);
};

const employeeNumberTaken = () => new AppError(409, 'user.employee_number_taken', [{ field: 'employee_number', key: 'user.employee_number_taken' }]);

/**
 * 064 review (2026-12-31): a name is a name. The route requires both, but a caller that reaches the service directly does not
 * go through it: an absent first or last name used to become the literal string `undefined` in an invitation (the field is
 * built with `String(...)`) and an insert the column refuses in a create. Same refusal as a missing address, one field over.
 */
const requiredName = (body: Record<string, unknown>, field: 'first_name' | 'last_name'): string => {
  const value = typeof body[field] === 'string' ? (body[field] as string).trim() : '';
  if (!value) throw validationError([{ field, key: 'validation.required' }]);
  return value;
};

/**
 * 064 (owner 2026-12-30): the sign-in name is taken.
 *
 * The name is a property of the platform, not of this screen: `identities.username` is unique across every clinic
 * (`identities_username_lower_key` on lower(username)) because the sign-in form names no clinic and nothing else could
 * tell two people apart, and `users.username` is unique inside its clinic beside it. The consequence an Owner meets on
 * the first day is that two clinics cannot both hold the same name, and the second one is told so.
 */
const signInNameTaken = () => new AppError(409, 'user.username_taken', [{ field: 'username', key: 'user.username_taken' }]);

/** 064: another member of the branch already carries this staff code. */
const staffCodeTaken = () => new AppError(409, 'user.staff_code_taken', [{ field: 'staff_codes', key: 'user.staff_code_taken' }]);

/**
 * 064 (owner 2026-12-30): the sign-in name a create ends up with. The screen always sends one; a caller that names none
 * gets the address's local part, numbered until it is free — the same rule the migration applied to the people who
 * existed before names did, so an older client or an import keeps working instead of failing over a field it never had.
 */
const resolveSignInName = async (wanted: string | null, email: string | null): Promise<string> => {
  const asked = (wanted ?? '').trim().toLowerCase();
  if (asked) {
    if (await identityService.usernameTaken(asked)) throw signInNameTaken();
    return asked;
  }
  return identityService.freeSignInName(email);
};

/**
 * 064 (owner 2026-12-30): the staff codes a save carries. A code belongs to the membership *in one branch* — it must name
 * a branch this member works in, it is unique inside that branch, and it is never blank. `staff_code` on its own is the
 * default branch's code, which is what the add-user form sends (a person added from a screen is added to that branch).
 */
const checkStaffCodes = async (
  body: Record<string, unknown>,
  branch_ids: readonly string[],
  default_branch_id: string,
  existingUserId?: string
): Promise<Map<string, string | null>> => {
  const codes = new Map<string, string | null>();
  const listed = Array.isArray(body.staff_codes) ? (body.staff_codes as { branch_id?: unknown; code?: unknown }[]) : [];
  const entries = [
    ...listed,
    ...(typeof body.staff_code === 'string' ? [{ branch_id: default_branch_id, code: body.staff_code }] : []),
  ];
  for (const entry of entries) {
    const branch_id = typeof entry.branch_id === 'string' ? entry.branch_id : default_branch_id;
    if (!branch_ids.includes(branch_id)) throw validationError([{ field: 'staff_codes', key: 'user.staff_code_other_branch' }]);
    const code = typeof entry.code === 'string' ? entry.code.trim() : '';
    if (!code) {
      codes.set(branch_id, null);
      continue;
    }
    if (code.length > STAFF_CODE_MAX) throw validationError([{ field: 'staff_codes', key: 'validation.invalid_value' }]);
    const holder = await userRepository.findStaffCodeHolder(branch_id, code);
    if (holder && holder.user_id !== existingUserId) throw staffCodeTaken();
    codes.set(branch_id, code);
  }
  return codes;
};

/**
 * The staff details of a create or an update: an empty employee number is no number (never a second "" in the
 * organisation); a number held by another user of the organisation is refused (409); the default room must be a room of
 * the user's branch (422) — a user moved to another branch without a new room loses the old one.
 */
const checkStaffDetails = async (
  data: { employee_number?: unknown; default_room_id?: unknown; branch_id?: unknown },
  organization_id: string,
  existing?: { id: string; branch_id: string; default_room_id: string | null }
) => {
  // Tenant isolation: a user's branch is a branch of the user's organisation (it scopes every default list they see).
  await assertBranchField(data.branch_id, organization_id);
  if (typeof data.employee_number === 'string') {
    data.employee_number = data.employee_number.trim() || null;
    if (data.employee_number && (await userRepository.findEmployeeNumberHolder(organization_id, data.employee_number as string, existing?.id))) {
      throw employeeNumberTaken();
    }
  }
  const branchId = (typeof data.branch_id === 'string' ? data.branch_id : existing?.branch_id) as string;
  if (data.default_room_id === undefined && existing?.default_room_id && branchId !== existing.branch_id) data.default_room_id = null;
  if (typeof data.default_room_id === 'string' && !(await userRepository.findRoomOfBranch(data.default_room_id, branchId))) {
    throw new AppError(422, 'user.room_other_branch', [{ field: 'default_room_id', key: 'user.room_other_branch' }]);
  }
};

/** Runs a write, turning a clash on the partial unique index (a race past the check) into the same 409. */
const guardEmployeeNumber = async <T>(write: () => Promise<T>): Promise<T> => {
  try {
    return await write();
  } catch (error) {
    if (userRepository.isEmployeeNumberClash(error)) throw employeeNumberTaken();
    throw error;
  }
};

/** 064: the same for the sign-in name (the unique index lives on the person the trigger opens) and the branch staff code. */
const guardSignInName = async <T>(write: () => Promise<T>): Promise<T> => {
  try {
    return await write();
  } catch (error) {
    if (userRepository.isUsernameClash(error)) throw signInNameTaken();
    throw error;
  }
};
const guardStaffCode = async <T>(write: () => Promise<T>): Promise<T> => {
  try {
    return await write();
  } catch (error) {
    if (userRepository.isStaffCodeClash(error)) throw staffCodeTaken();
    throw error;
  }
};

export const createUser = async (body: Record<string, unknown>, actor: Actor, meta: InviteMeta = { ip_address: null, user_agent: null }) => {
  refuseFreeTextAvatar(body);
  const data = pick(body, USER_CREATE_FIELDS) as Prisma.UserUncheckedCreateInput;
  // Tenant isolation: users are always created inside the actor's organisation.
  data.organization_id = actor.organization_id;
  // 064: the e-mail is optional. With one, the checks and the invitation below are exactly what they were; without one
  // there is nothing to verify and nothing to invite by, so the clinic sets the password itself (as this form does).
  const email = typeof data.email === 'string' && data.email.trim() !== '' ? data.email.trim().toLowerCase() : null;
  data.email = email;
  // 064 (owner 2026-12-30): a blank name is no name — a caller off the route must not turn `''` into a random one. Without
  // a name and without an address there is nothing to sign in with.
  const wanted = typeof data.username === 'string' && data.username.trim() !== '' ? data.username : null;
  // 064 review (2026-12-31): this refusal is why an empty name with no address can never reach the derivation below — there is
  // nothing to sign in with, so no name is invented for it. With an address, the derivation is the older-client path.
  if (!wanted && !email) throw validationError([{ field: 'username', key: 'validation.required' }]);
  // 064 review (2026-12-31): both names, before anything is written — an absent one is a column the insert refuses.
  data.first_name = requiredName(body, 'first_name');
  data.last_name = requiredName(body, 'last_name');
  // 035 (§6 rule 32) + finish plan D13 (account enumeration, audit C1-10 / C2-07): a person who already has an account (in another
  // clinic) is never told so - the request becomes an invitation, a pending membership of that person who accepts with their own
  // password (a clinic never sets it). The inviter gets the same 201 a new person's creation answers with.
  //
  // 064 (owner 2026-12-30): this branch runs *before* the name is resolved, and that order is the rule. A name is unique
  // across the platform, so the person being invited already holds theirs: a name check first would answer 409 for exactly
  // the person this branch exists to add — the flow for adding an existing person to a second clinic could never run — and
  // that 409 is itself the disclosure the branch was built to avoid, available for any name an Owner cares to type.
  if (email && (await authService.emailInUse(email))) {
    const invited = await inviteUser({ ...body, email, ...(wanted ? { username: wanted } : {}) }, { id: actor.id, organization_id: actor.organization_id, branch_id: data.branch_id as string }, meta);
    return getUser(invited.id, actor.organization_id);
  }
  // 064 (owner 2026-12-30): the sign-in name is what identifies a person now — lower case, and unique across the platform,
  // because the sign-in form asks for the name alone and nothing else could tell two people apart.
  const username = await resolveSignInName(wanted, email);
  data.username = username;
  if (await userRepository.findUsernameHolder(actor.organization_id, username)) throw signInNameTaken();
  if (email && (await userRepository.findByEmail(actor.organization_id, email))) throw conflict('errors.email_taken');
  // 064 review (2026-12-31, security): a password is required at this boundary, not only at the route. `String(body.password)`
  // turned an absent one into the literal string `undefined`, so a caller that reached the service without one created a member
  // whose password anyone could guess. The route owns the strength policy (`strongPassword`); this is the service's own
  // guarantee that there was something to hash at all. `inviteUser` needs none — it hashes a random value nobody holds.
  // 064 review (2026-12-31, security): a string of spaces is not blank by `length` and is not a password either, so the test
  // is on the trimmed value. The hash is made from the password as given, never from a string built out of what was absent.
  if (typeof body.password !== 'string' || body.password.trim() === '') throw validationError([{ field: 'password', key: 'validation.required' }]);
  const role_ids = body.role_ids as string[];
  await resolveRoles(actor, role_ids);
  await checkStaffDetails(data, actor.organization_id);
  // 047 (MVP v1.45 §6 rule 35): the branches the new member works in — the default alone unless the admin chose more.
  const branchIds = await checkMemberBranches(actor.organization_id, Array.isArray(body.branch_ids) ? (body.branch_ids as string[]) : [data.branch_id], data.branch_id);
  const password_hash = await bcrypt.hash(body.password as string, HASH_ROUNDS);
  // 028 (P36): an active user (and a provider) counts against the plan.
  const active = data.status === undefined || data.status === 'active';
  const needs = active ? [{ kind: 'users' as const, add: 1 }, { kind: 'providers' as const, add: data.is_provider === true ? 1 : 0 }] : [];
  // 064: the staff code of each branch the member works in.
  const staffCodes = await checkStaffCodes(body, branchIds, data.branch_id as string);
  const created = await limitService.guard(actor.organization_id, needs, () =>
    guardSignInName(() => guardStaffCode(() => guardEmployeeNumber(() => userRepository.create({ ...data, password_hash }, [...new Set(role_ids)]))))
  );
  await setMemberBranches(created.id, branchIds, staffCodes);
  return getUser(created.id, actor.organization_id);
};

// ---- 031 staff invitations (MVP v1.26 §6 rule 25; research R13) -------------------------------------------------

export interface InviteActor extends Actor {
  branch_id: string;
}

export interface InviteMeta {
  ip_address: string | null;
  user_agent: string | null;
}

const inviteAudit = (actor: InviteActor, meta: InviteMeta, action: 'create' | 'update', userId: string, description: string, created: Record<string, unknown> | null) =>
  auditService.record({
    organization_id: actor.organization_id,
    branch_id: actor.branch_id,
    user_id: actor.id,
    action,
    entity_type: 'user',
    entity_id: userId,
    description,
    changes: created ? Object.fromEntries(Object.entries(created).map(([field, after]) => [field, { before: null, after }])) : null,
    ...meta,
  });

const mailInvitation = async (user: { id: string; email: string | null; first_name: string; last_name: string }, organization_id: string) => {
  const clinic = await userRepository.findOrganizationBrief(organization_id);
  if (!clinic) throw notFound('errors.not_found');
  // 035 (§6 rule 32): a person who already has an account is asked to sign in to accept, not to choose a password.
  const identityId = await identityService.identityIdOf(user.id);
  const existingAccount = identityId ? await identityService.hasOtherMembership(identityId, user.id) : false;
  await invitation.sendInvitation(user, clinic, await invitation.issueInvitation(user.id), existingAccount);
};

/**
 * `POST /users/invitations` (Users Write): the person is created `invited` — roles and provider flag set, a password
 * nobody holds — and counts against the plan like an active user; the e-mail carries a 72-hour single-use link.
 */
export const inviteUser = async (body: Record<string, unknown>, actor: InviteActor, meta: InviteMeta) => {
  const email = String(body.email ?? '').trim().toLowerCase();
  // 064 review (2026-12-31): an invitation is an e-mail. The link that lets the person set their password is sent to that
  // address and to nothing else, so an invitation with no address would be a membership nobody can accept. The route already
  // requires one; this is the refusal for a caller that reaches the service directly, and it comes before the address is
  // used to derive anything (an absent one used to become the literal name `undefined`).
  if (!email) throw validationError([{ field: 'email', key: 'validation.required' }]);
  // Already a member of this clinic (in any state): refused. 035 (§6 rule 32): a person with an account elsewhere is
  // invited as a further membership of that person — they accept by signing in with their own password.
  if (await userRepository.findByEmail(actor.organization_id, email)) throw conflict('errors.email_taken');
  // 064 (owner 2026-12-30): the person first, the name second. Someone who already has an account keeps the sign-in name
  // they hold — a second clinic neither renames them nor learns that the name exists, because the invitation is the answer
  // either way. Only a person new to the platform gets a name resolved here, and only then can a name be refused.
  const person = await identityService.findByEmail(email);
  const wanted = typeof body.username === 'string' && body.username.trim() !== '' ? body.username : null;
  const username = person ? person.username ?? (await resolveSignInName(wanted, email)) : await resolveSignInName(wanted, email);
  if (!person && (await userRepository.findUsernameHolder(actor.organization_id, username))) throw signInNameTaken();
  const role_ids = [...new Set(body.role_ids as string[])];
  await resolveRoles(actor, role_ids);
  const data = {
    organization_id: actor.organization_id,
    branch_id: typeof body.branch_id === 'string' ? body.branch_id : actor.branch_id,
    username,
    email,
    first_name: requiredName(body, 'first_name'),
    last_name: requiredName(body, 'last_name'),
    is_provider: body.is_provider === true,
    status: 'invited' as const,
  };
  await checkStaffDetails(data, actor.organization_id);
  const password_hash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), HASH_ROUNDS);
  const needs = [{ kind: 'users' as const, add: 1 }, { kind: 'providers' as const, add: data.is_provider ? 1 : 0 }];
  const user = await limitService.guard(actor.organization_id, needs, () =>
    guardSignInName(() => userRepository.create({ ...data, password_hash, ...(person ? { identity_id: person.id } : {}) }, role_ids))
  );
  await mailInvitation(user, actor.organization_id);
  await inviteAudit(actor, meta, 'create', user.id, 'invite', { email, first_name: data.first_name, last_name: data.last_name, is_provider: data.is_provider, status: 'invited', role_ids });
  return user;
};

/** `POST /users/:id/invitation` — a new link (the old one dies); only for a user still `invited` (409 otherwise). */
export const resendInvitation = async (id: string, actor: InviteActor, meta: InviteMeta) => {
  const user = await getUser(id, actor.organization_id);
  if (user.status !== 'invited') throw conflict('errors.not_invited');
  await mailInvitation(user, actor.organization_id);
  await inviteAudit(actor, meta, 'update', user.id, 'invite_resend', null);
  return { status: 'sent' as const };
};

/**
 * `POST /api/public/invitations/accept` — a valid link and a strong password activate the user and sign them in like a
 * password reset (a factor challenge first for Owners and Admins when it is required).
 */
export const acceptInvitation = async (
  token: string, password: string, ctx: authService.SessionContext, meta: InviteMeta,
  // #694: the profile's capabilities, passed through to the sign-in this ends in. The route passes nothing; a case that still exercises the second
  // step passes a literal, so the invitation flow keeps that coverage at the service boundary after the capability went off.
  able: DeploymentCapabilities = capabilitiesOf(env)
) => {
  const refused = () => new AppError(400, 'errors.validation_error', [{ field: 'token', key: 'errors.invitation_invalid' }]);
  // 064 review (2026-12-31, security): the same boundary as a create. `isStrongPassword` reads `value.length`, so a null from a
  // caller that did not come through the route threw a TypeError and answered 500; and a whitespace-only password is no
  // password. Both are a field error here, before the link is looked at or spent.
  if (typeof password !== 'string' || password.trim() === '') throw validationError([{ field: 'password', key: 'validation.required' }]);
  const pendingId = await invitation.peekInvitation(token);
  const user = pendingId ? await authService.userForInvitation(pendingId) : null;
  if (!user || user.status !== 'invited') throw refused();
  // 035 (§6 rule 32): a person who already has an account proves their own password (counted towards their lock-out)
  // before the link is spent; a new person chooses the password, which becomes the person's.
  const existingAccount = await identityService.hasOtherMembership(user.identity_id, user.id);
  if (existingAccount) {
    await authService.provePassword(await identityService.findById(user.identity_id), password, ctx);
  } else {
    // §6 rule 7: the new person's password — strong and not a well-known one (the validator no longer knows the case).
    if (!isStrongPassword(password)) throw validationError([{ field: 'password', key: 'validation.password_weak' }]);
    if (isWeakPassword(password)) throw validationError([{ field: 'password', key: 'errors.password_too_common' }]);
  }
  // Audit 2026-10-19: the link is spent before anything is written, so two requests with it cannot both succeed.
  if ((await invitation.takeInvitation(token)) !== user.id) throw refused();
  if (!existingAccount) await identityService.setPassword(user.identity_id, await bcrypt.hash(password, HASH_ROUNDS));
  await runAsOrganization(user.organization_id, () => userRepository.update(user.id, { status: 'active' }));
  return authService.signInAfterPasswordSet(user.id, ctx, meta, 'invite_accept', able);
};

/**
 * `GET /api/public/invitations/:token` (035, §6 rule 32): which form the invitation page shows — *Sign in to join* for a
 * person who already has an account, *Choose your password* otherwise. Nothing is spent; an unknown link answers 404.
 */
export const invitationInfo = async (token: string) => {
  const pendingId = await invitation.peekInvitation(token);
  const user = pendingId ? await authService.userForInvitation(pendingId) : null;
  if (!user || user.status !== 'invited') throw notFound('errors.invitation_invalid');
  const clinic = await runAsOrganization(user.organization_id, () => userRepository.findOrganizationBrief(user.organization_id));
  return {
    organization: { name: clinic?.name ?? '', name_ar: clinic?.name_ar ?? null },
    existing_account: await identityService.hasOtherMembership(user.identity_id, user.id),
  };
};

export const listUsers = (organization_id: string) => userRepository.findMany(organization_id);

export const getUser = async (id: string, organization_id: string) => {
  const user = await userRepository.findById(id, organization_id);
  if (!user) throw notFound('errors.user_not_found');
  return user;
};

export const updateUser = async (id: string, body: Record<string, unknown>, actor: Actor) => {
  const existing = await getUser(id, actor.organization_id);
  refuseFreeTextAvatar(body);
  const data = pick(body, USER_UPDATABLE_FIELDS) as Prisma.UserUncheckedUpdateInput;
  // Spec §6 rule 26 (MVP v1.29, audit AUD-18): an Owner's e-mail, password and status are changed by an Owner only.
  const accountChange =
    (typeof data.email === 'string' && data.email !== existing.email) ||
    (typeof body.password === 'string' && body.password.length > 0) ||
    (data.status !== undefined && data.status !== existing.status);
  if (accountChange) await permissionService.assertMayChangeOwnerAccount(actor.id, id, existing.roles.map((r) => r.slug));
  await checkStaffDetails(data, actor.organization_id, existing);
  // 035 (§6 rules 31, 33): the sign-in e-mail and the password are the person's — a clinic changes them only while the
  // person belongs to no other clinic (else they change them themselves); they are written on the identity.
  const emailChange = typeof data.email === 'string' && data.email !== existing.email ? data.email.trim().toLowerCase() : null;
  const newPassword = typeof body.password === 'string' && body.password.length > 0 ? body.password : null;
  const identityId = emailChange || newPassword ? await identityService.identityIdOf(id) : null;
  if (identityId && (await identityService.hasOtherMembership(identityId, id))) throw conflict(emailChange ? 'errors.email_shared' : 'errors.account_shared');
  if (emailChange) {
    // Case-insensitive (§6 rule 26): only another person's address is taken — not this user's own, in other capitals.
    const holder = await userRepository.findByEmail(actor.organization_id, emailChange);
    if (holder && holder.id !== id) throw conflict('errors.email_taken');
    const person = await identityService.findByEmail(emailChange);
    // D13: an address that belongs to a person elsewhere answers like one taken here - nothing tells the clinic who has an account.
    if (person && person.id !== identityId) throw conflict('errors.email_taken');
    delete data.email; // written below with the identity, which keeps the copy in step
  }
  const passwordHash = newPassword ? await bcrypt.hash(newPassword, HASH_ROUNDS) : null;
  const deactivating = data.status !== undefined && data.status !== 'active' && existing.status === 'active';
  // 031: an invited user moved to any other status (deactivated, or activated by hand) — the e-mailed link dies.
  const leavesInvited = existing.status === 'invited' && data.status !== undefined && data.status !== 'invited';
  // SEC-04 (§6 rule 32): a pending membership of a person who already has an account is opened only by that person accepting the
  // invitation with their own password - an administrator cannot activate it by hand (it would sign them in to this clinic unasked).
  if (existing.status === 'invited' && data.status === 'active') {
    const person = await identityService.identityIdOf(id);
    if (person && (await identityService.hasOtherMembership(person, id))) throw conflict('errors.invitation_accept_required');
  }
  if (deactivating && existing.roles.some((r) => r.slug === 'owner')) await assertNotLastOwner(actor, id);
  const passwordSet = passwordHash !== null;
  // 028 (P36): reactivating a user, or switching *provider* on for an active one, adds to the plan's counts.
  const nextActive = (data.status ?? existing.status) === 'active';
  const nextProvider = (data.is_provider ?? existing.is_provider) === true;
  // 031: an invited user already holds a seat (and a provider seat when flagged).
  const holdsSeat = existing.status === 'active' || existing.status === 'invited';
  const heldProvider = holdsSeat && existing.is_provider;
  const needs = [
    { kind: 'users' as const, add: nextActive && !holdsSeat ? 1 : 0 },
    { kind: 'providers' as const, add: nextActive && nextProvider && !heldProvider ? 1 : 0 },
  ];
  // 047 (MVP v1.45 §6 rule 35): the branches the member works in — checked before the write (the default always among them).
  const nextDefault = (typeof data.branch_id === 'string' ? data.branch_id : existing.branch_id) as string;
  const currentBranches = existing.branch_ids;
  // Without a list, a new default replaces the old one in the set (a member "moved" to another branch no longer works in the old).
  const nextBranches = Array.isArray(body.branch_ids)
    ? (body.branch_ids as string[])
    : [...new Set([...currentBranches.filter((b) => b !== existing.branch_id), nextDefault])];
  const branchesChange = Array.isArray(body.branch_ids) || nextDefault !== existing.branch_id;
  const checkedBranches = branchesChange ? await checkMemberBranches(actor.organization_id, nextBranches, nextDefault) : [];
  // 064: the staff code of each branch travels with the branch rows — a code is per branch, never a column on the person.
  const staffCodes = await checkStaffCodes(body, branchesChange ? checkedBranches : currentBranches, nextDefault, id);
  let updated = await limitService.guard(actor.organization_id, needs, () => guardSignInName(() => guardEmployeeNumber(() => userRepository.update(id, data))));
  if (branchesChange) {
    await setMemberBranches(id, checkedBranches, staffCodes);
    updated = await getUser(id, actor.organization_id);
  } else if (staffCodes.size > 0) {
    await setMemberBranches(id, currentBranches, staffCodes);
    updated = await getUser(id, actor.organization_id);
  }
  if (identityId && emailChange) {
    await identityService.changeEmail(identityId, emailChange);
    updated = await getUser(id, actor.organization_id);
  }
  if (identityId && passwordHash) await identityService.setPassword(identityId, passwordHash);
  if (leavesInvited) await invitation.revokeInvitation(id);
  // 026 (R6, D4, FR-005): an administrator setting a password, or moving the account away from `active`, ends
  // every one of its sessions and refuses its current access token on the very next request.
  if (passwordSet || deactivating) await authService.revokeUser(id);
  // 028 (P48): a support session acting as this user ends with the account.
  if (deactivating) await supportSessionService.endAllFor({ target_user_id: id }, 'target_deactivated');
  return updated;
};

/**
 * `PUT /users/me/sign-in-email` (035, §6 rule 33): the person changes the e-mail they sign in with — current password
 * required (a wrong one counts towards their lock-out); every clinic's copy follows; the old address is told; each
 * clinic of the person records it.
 */
export const changeSignInEmail = async (actor: { id: string; organization_id: string; branch_id: string }, email: string, currentPassword: string, meta: InviteMeta) => {
  const next = email.trim().toLowerCase();
  const identityId = await identityService.identityIdOf(actor.id);
  const identity = identityId ? await identityService.findById(identityId) : null;
  if (!identity) throw notFound('errors.user_not_found');
  await authService.assertCurrentPassword(identity, currentPassword);
  if (next === identity.email) return { email: next };
  const holder = await identityService.findByEmail(next);
  if (holder && holder.id !== identity.id) throw conflict('errors.email_taken');
  const memberships = await identityService.membershipsOf(identity.id);
  await identityService.changeEmail(identity.id, next);
  // 064: the old address is told only when there was one.
  if (identity.email) await invitation.sendSignInEmailNotice(identity.email, next, (await userRepository.findOrganizationBrief(actor.organization_id))?.locale);
  for (const m of memberships) {
    await auditService.record({
      organization_id: m.organization_id,
      branch_id: m.branch_id,
      user_id: m.id,
      action: 'update',
      entity_type: 'user',
      entity_id: m.id,
      description: 'user.sign_in_email',
      changes: { email: { before: identity.email, after: next } },
      ...meta,
    });
  }
  return { email: next };
};

export const deleteUser = async (id: string, actor: Actor) => {
  const existing = await getUser(id, actor.organization_id);
  await permissionService.assertMayChangeOwnerAccount(actor.id, id, existing.roles.map((r) => r.slug));
  if (existing.status === 'active' && existing.roles.some((r) => r.slug === 'owner')) await assertNotLastOwner(actor, id);
  const removed = await userRepository.softDelete(id);
  await authService.revokeUser(id);
  await invitation.revokeInvitation(id);
  await supportSessionService.endAllFor({ target_user_id: id }, 'target_deactivated');
  return removed;
};

/** PUT /users/:id/roles — replaces the whole role set (spec §6 rule 3: never empty). */
export const assignRoles = async (id: string, role_ids: string[], actor: Actor) => {
  const existing = await getUser(id, actor.organization_id);
  const previousSlugs = existing.roles.map((r) => r.slug);
  const roles = await resolveRoles(actor, role_ids, previousSlugs);
  const losesOwner = previousSlugs.includes('owner') && !roles.some((r) => r.slug === 'owner');
  if (losesOwner && existing.status === 'active') await assertNotLastOwner(actor, id);
  const result = await userRepository.setRoles(id, [...new Set(role_ids)]);
  for (const id_ of new Set(role_ids)) logEvent('role.changed', { role_id: id_, change: 'assigned' });
  for (const role of existing.roles) if (!role_ids.includes(role.id)) logEvent('role.changed', { role_id: role.id, change: 'unassigned' });
  return result;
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
export const alertsFor = async (actor: SelfActor, language: 'en' | 'ar' = 'en') => {
  const [profile, grants, roles] = await Promise.all([userRepository.findAlertProfile(actor.id), permissionService.effectivePermissions(actor.id), permissionService.rolesOfUser(actor.id)]);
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
    language,
    roles,
  });
};

// ---- 021 US18 staff photo (MVP v1.16 §6 rule 13) --------------------------------------------------------------

/**
 * Replaces a user's photo. The new file is written first and its key saved; only then is the previous file removed — a
 * refused or failed upload leaves the previous photo in place (§21 edge case 8).
 */
const replaceAvatar = async (id: string, organization_id: string, file: { buffer: Buffer }) => {
  const previous = await userRepository.findAvatar(id, organization_id);
  if (previous === undefined) throw notFound('errors.user_not_found');
  const bytes = file.buffer.length;
  const previousBytes = (await userRepository.findAvatarBytes(id, organization_id)) ?? 0;
  // 028 (P36): the photo's bytes count against the plan's storage (a replacement only adds the difference).
  return limitService.guard(organization_id, [{ kind: 'storage_bytes', add: bytes - previousBytes }], async () => {
    const key = await storeImage({ organizationId: organization_id, kind: 'avatar', ownerId: id, file });
    let updated: Awaited<ReturnType<typeof userRepository.update>>;
    try {
      updated = await userRepository.update(id, { avatar: key, avatar_bytes: bytes });
    } catch (error) {
      await removeImage(key);
      throw error;
    }
    if (previous !== key) await removeImage(previous);
    return { user: updated, previous };
  });
};

/** `POST /users/:id/avatar` (Users Write): the audit middleware records the update (the `avatar` key before and after). */
export const uploadAvatar = async (id: string, file: { buffer: Buffer }, actor: Actor) => (await replaceAvatar(id, actor.organization_id, file)).user;

/**
 * `POST /users/me/avatar` (self-service): the audit middleware cannot resolve `me` (014 research R4), so the service
 * records the update itself.
 */
export const uploadMyAvatar = async (actor: SelfActor, file: { buffer: Buffer }, ctx: RequestContext = {}) => {
  const { user, previous } = await replaceAvatar(actor.id, actor.organization_id, file);
  await auditService.record({
    organization_id: actor.organization_id,
    branch_id: actor.branch_id,
    user_id: actor.id,
    action: 'update',
    entity_type: 'user',
    entity_id: actor.id,
    description: auditService.describe('update', 'user', actor.id),
    changes: { avatar: { before: previous ?? null, after: user.avatar } },
    ip_address: ctx.ip_address ?? null,
    user_agent: ctx.user_agent ?? null,
  });
  return user;
};

/** A user's photo — any signed-in member of the organisation; 404 while there is none (cards show initials). */
export const openAvatar = async (id: string, organization_id: string) => {
  const key = await userRepository.findAvatar(id, organization_id);
  if (key === undefined) throw notFound('errors.user_not_found');
  const image = await readImage(key, organization_id);
  if (!image) throw notFound('user.avatar_missing');
  return image;
};
