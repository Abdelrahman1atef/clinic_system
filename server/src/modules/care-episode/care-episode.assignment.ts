import type { Prisma } from '@prisma/client';
import { CARE_EPISODE_POLICY_MODE } from '../../config/env';
import { conflict, forbidden, notFound } from '../../shared/errors';
import * as permissionService from '../permission/permission.service';
import * as entitlementService from '../entitlement/entitlement.service';
import { allowedBranchIds, worksIn } from '../branch/branch.service';
import * as auditService from '../audit/audit.service';
import * as identityRepository from '../identity/identity.repository';
import { createResponsibilityChangedNotifications, invalidateResponsibilityNotificationCounts } from './care-episode.notifications';
import { invalidateResponsibilityCaches } from './care-episode.cache';
import { lockActiveEpisodeMembers, lockCareEpisode, lockCareEpisodeByParent, lockUserPermissionRoles } from './care-episode.lock';
import * as repo from './care-episode.repository';

export type TransferKind = 'provider' | 'receptionist';
export interface AssignmentActor { id: string; organization_id: string }
export type AssignmentParent = { type: 'appointment' | 'encounter'; id: string };
type Episode = {
  id: string; organization_id: string; branch_id: string; revision: number; status: 'active' | 'assignment_required' | 'closed';
  patient_id: string;
  responsible_provider_id: string; responsible_receptionist_id: string | null; booked_provider_id: string;
  appointment_id: string | null; encounter_id: string | null; encounter_status: string | null; appointment_status: string | null;
};

const retainsBranchAccess = (tx: Prisma.TransactionClient, userId: string, episode: Episode,
  grants: readonly permissionService.EffectivePermission[]) =>
  grants.some((grant) => grant.resource === 'branches' && grant.action === 'access_all') ||
  repo.memberWorksInBranch(tx, userId, episode.organization_id, episode.branch_id);

const canInitiateOffer = (grants: readonly permissionService.EffectivePermission[], kind: TransferKind, missingAssignment: boolean) => {
  const capability = missingAssignment ? 'resolve_assignment' : kind === 'provider' ? 'transfer' : 'handover_desk';
  if (!grants.some((grant) => grant.resource === 'care_episodes' && grant.action === capability)) return false;
  if (missingAssignment) return true;
  const resource = kind === 'provider' ? 'encounters' : 'appointments';
  return grants.some((grant) => grant.resource === resource && grant.action === 'update');
};

const episodeByParent = async (tx: Prisma.TransactionClient, parent: { type: 'appointment' | 'encounter'; id: string }, orgId: string, lock = false) => {
  if (lock && !(await lockCareEpisodeByParent(tx, parent, orgId))) return null;
  const rows = parent.type === 'appointment'
    ? await tx.$queryRaw<Episode[]>`
    SELECT ce.id, ce.organization_id, ce.branch_id, COALESCE(e.patient_id, a.patient_id)::uuid AS patient_id, ce.revision, ce.status::text AS status,
      ce.responsible_provider_id, ce.responsible_receptionist_id, ce.booked_provider_id,
      ce.appointment_id, ce.encounter_id, e.status::text AS encounter_status, a.status::text AS appointment_status
    FROM care_episodes ce LEFT JOIN encounters e ON e.id = ce.encounter_id LEFT JOIN appointments a ON a.id = ce.appointment_id
    WHERE ce.organization_id = ${orgId}::uuid AND ce.appointment_id = ${parent.id}::uuid`
    : await tx.$queryRaw<Episode[]>`
    SELECT ce.id, ce.organization_id, ce.branch_id, COALESCE(e.patient_id, a.patient_id)::uuid AS patient_id, ce.revision, ce.status::text AS status,
      ce.responsible_provider_id, ce.responsible_receptionist_id, ce.booked_provider_id,
      ce.appointment_id, ce.encounter_id, e.status::text AS encounter_status, a.status::text AS appointment_status
    FROM care_episodes ce LEFT JOIN encounters e ON e.id = ce.encounter_id LEFT JOIN appointments a ON a.id = ce.appointment_id
    WHERE ce.organization_id = ${orgId}::uuid AND ce.encounter_id = ${parent.id}::uuid`;
  return rows[0] ?? null;
};

const targetEligible = async (tx: Prisma.TransactionClient, kind: TransferKind, userId: string, orgId: string, branchId: string) => {
  const user = await tx.user.findFirst({
    where: {
      id: userId,
      organization_id: orgId,
      status: 'active',
      OR: [{ branch_id: branchId }, { branches: { some: { organization_id: orgId, branch_id: branchId } } }],
      ...(kind === 'provider'
        ? { is_provider: true }
        : { user_roles: { some: { organization_id: orgId, role: { slug: 'receptionist' } } } }),
    },
    select: { id: true },
  });
  return user != null && identityRepository.hasActiveIdentity(userId, orgId);
};

const parentEpisode = (parent: AssignmentParent, actor: AssignmentActor) => repo.findParentEpisode(parent, actor.organization_id);

/** Assignment context exposes only the current assignees and pending offers, never clinical encounter content. */
export const getAssignmentContext = async (parent: AssignmentParent, actor: AssignmentActor) => {
  const grants = await permissionService.effectivePermissions(actor.id) ?? [];
  const canResolveMissing = grants.some((grant) => grant.resource === 'care_episodes' && grant.action === 'resolve_assignment');
  if (CARE_EPISODE_POLICY_MODE !== 'strict' && !canResolveMissing) throw conflict('errors.care_episode_policy_inactive');
  const episode = await parentEpisode(parent, actor);
  if (!episode || !worksIn(episode.branch_id)) throw notFound(parent.type === 'appointment' ? 'errors.appointment_not_found' : 'errors.encounter_not_found');
  const deskMembership = episode.responsible_receptionist_id ? await repo.findActiveMember(episode.responsible_receptionist_id, actor.organization_id) : null;
  const deskOwnerActive = Boolean(deskMembership && await identityRepository.hasActiveIdentity(deskMembership.id, actor.organization_id));
  const has = (resource: string, action: string) => grants.some((grant) => grant.resource === resource && grant.action === action);
  const isProvider = episode.responsible_provider_id === actor.id;
  const isReceptionist = episode.responsible_receptionist_id === actor.id;
  const assignmentOpen = episode.status !== 'closed' && (episode.encounter
    ? episode.encounter.status === 'in_progress'
    : ['scheduled', 'confirmed', 'awaiting_payment', 'checked_in'].includes(episode.appointment?.status ?? ''));
  if (!isProvider && !isReceptionist && !has('care_episodes', 'resolve_assignment')) throw forbidden('errors.care_episode_not_responsible');
  const strict = CARE_EPISODE_POLICY_MODE === 'strict';
  if (!strict && (!assignmentOpen || deskOwnerActive)) throw conflict('errors.care_episode_policy_inactive');
  return {
    episode_id: episode.id, parent_type: parent.type, parent_id: parent.id, branch_id: episode.branch_id, revision: episode.revision, status: episode.status,
    encounter_status: episode.encounter?.status ?? null, appointment_status: episode.appointment?.status ?? null,
    responsible_provider: episode.provider, responsible_receptionist: episode.receptionist,
    pending_offers: strict ? await repo.pendingOffers(actor.organization_id, episode.id) : [],
    assignment_history: strict ? await repo.assignmentHistory(actor.organization_id, episode.id) : [],
    capabilities: {
      offer_provider: CARE_EPISODE_POLICY_MODE === 'strict' && assignmentOpen && isProvider && has('care_episodes', 'transfer') && has('encounters', 'update'),
      handover_desk: CARE_EPISODE_POLICY_MODE === 'strict' && assignmentOpen && isReceptionist && has('care_episodes', 'handover_desk') && has('appointments', 'update'),
      resolve_assignment: assignmentOpen && has('care_episodes', 'resolve_assignment') && !deskOwnerActive,
    },
  };
};

/** Candidate list is branch-bound, active, licensed by role, and minimal for the transfer picker. */
export const listAssignmentTargets = async (parent: AssignmentParent, kind: TransferKind, actor: AssignmentActor) => {
  const episode = await parentEpisode(parent, actor);
  if (!episode || !worksIn(episode.branch_id)) throw notFound(parent.type === 'appointment' ? 'errors.appointment_not_found' : 'errors.encounter_not_found');
  const grants = await permissionService.effectivePermissions(actor.id) ?? [];
  const deskMembership = episode.responsible_receptionist_id ? await repo.findActiveMember(episode.responsible_receptionist_id, actor.organization_id) : null;
  const deskOwnerActive = Boolean(deskMembership && await identityRepository.hasActiveIdentity(deskMembership.id, actor.organization_id));
  const missingDesk = !deskOwnerActive;
  const requiredCapability = kind === 'provider' ? 'transfer' : missingDesk ? 'resolve_assignment' : 'handover_desk';
  const requiredResource = kind === 'provider' ? 'encounters' : 'appointments';
  const canManageMissing = kind === 'receptionist' && missingDesk && grants.some((grant) => grant.resource === 'care_episodes' && grant.action === 'resolve_assignment');
  if (CARE_EPISODE_POLICY_MODE !== 'strict' && !canManageMissing) throw conflict('errors.care_episode_policy_inactive');
  if (!grants.some((grant) => grant.resource === 'care_episodes' && grant.action === requiredCapability) ||
      (!canManageMissing && !grants.some((grant) => grant.resource === requiredResource && grant.action === 'update'))) throw forbidden('errors.care_episode_original_grant_required');
  if (!canManageMissing && episode.responsible_provider_id !== actor.id && episode.responsible_receptionist_id !== actor.id) throw forbidden('errors.care_episode_not_responsible');
  if (episode.status === 'closed' || episode.encounter?.status && episode.encounter.status !== 'in_progress' ||
      !episode.encounter && !['scheduled', 'confirmed', 'awaiting_payment', 'checked_in'].includes(episode.appointment?.status ?? '')) throw conflict('errors.care_episode_transfer_unavailable');
  const candidateMemberships = await repo.assignmentTargets({ organizationId: actor.organization_id, branchId: episode.branch_id, actorId: actor.id, kind });
  const active = await Promise.all(candidateMemberships.map(async (candidate) =>
    (await identityRepository.hasActiveIdentity(candidate.id, actor.organization_id)) ? candidate : null));
  return active.filter((candidate): candidate is NonNullable<typeof candidate> => candidate !== null);
};

/** Targeted users can review an offer without encounter-read access; the inbox returns no clinical notes or patient demographics. */
export const listMyTransferOffers = async (actor: AssignmentActor) => {
  const grants = await permissionService.effectivePermissions(actor.id) ?? [];
  const has = (action: string) => grants.some((grant) => grant.resource === 'care_episodes' && grant.action === action);
  if (!['accept_transfer', 'transfer', 'handover_desk', 'resolve_assignment'].some(has)) throw forbidden();
  const rows = await repo.transferOffersForUser(actor, allowedBranchIds(), {
    resolutionOnly: CARE_EPISODE_POLICY_MODE !== 'strict',
    accept: has('accept_transfer'), resolve: has('resolve_assignment'),
    transfer: has('transfer'), handover: has('handover_desk'),
  });
  return rows.map((row) => ({
    id: row.id, kind: row.kind, status: row.status, reason: row.reason, reason_category: row.reason_category,
    expected_revision: row.expected_revision, expires_at: row.expires_at, created_at: row.created_at,
    initiated_by_id: row.initiated_by_id, target_user_id: row.target_user_id,
    is_target: row.target_user_id === actor.id,
    from_user: row.from_user, target_user: row.target_user, initiator: row.initiator, episode: row.episode,
  }));
};

export const createTransferOffer = async (input: {
  encounterId?: string; appointmentId?: string; actor: AssignmentActor; kind: TransferKind; targetId: string; expectedRevision: number;
  idempotencyKey: string; reason: string; reasonCategory: string; evidenceReference?: string; resolveMissing?: boolean;
}) => {
  if (CARE_EPISODE_POLICY_MODE !== 'strict' && !input.resolveMissing) throw conflict('errors.care_episode_policy_inactive');
  const reason = input.reason.trim();
  if (reason.length < 10 || reason.length > 500) throw conflict('errors.care_episode_reason_required');
  if (input.resolveMissing && !input.evidenceReference?.trim()) throw conflict('errors.care_episode_evidence_required');
  if (!input.resolveMissing && input.reasonCategory === 'missing_assignment') throw conflict('errors.care_episode_transfer_unavailable');
  if (!input.encounterId && !input.appointmentId) throw conflict('errors.care_episode_parent_required');
  const entitlements = await entitlementService.resolve(input.actor.organization_id);
  return repo.transaction(async (tx) => {
    const episode = await episodeByParent(tx, input.encounterId ? { type: 'encounter', id: input.encounterId } : { type: 'appointment', id: input.appointmentId! }, input.actor.organization_id, true);
    if (!episode || !worksIn(episode.branch_id)) throw notFound(input.encounterId ? 'errors.encounter_not_found' : 'errors.appointment_not_found');
    const fromId = input.kind === 'provider' ? episode.responsible_provider_id : episode.responsible_receptionist_id;
    const activeIds = await lockActiveEpisodeMembers(tx, episode.organization_id, [
      input.actor.id, input.targetId, ...(input.kind === 'receptionist' && fromId ? [fromId] : []),
    ]);
    if (!activeIds.includes(input.actor.id)) throw forbidden('errors.care_episode_not_responsible');
    if (!activeIds.includes(input.targetId)) throw notFound('errors.care_episode_target_not_eligible');
    if (episode.revision !== input.expectedRevision) throw conflict('errors.stale_update');
    if (episode.status !== 'active' && !(episode.status === 'assignment_required' && (input.resolveMissing || input.kind === 'provider'))) throw conflict('errors.care_episode_transfer_unavailable');
    if (episode.encounter_status && episode.encounter_status !== 'in_progress') throw conflict('errors.care_episode_transfer_unavailable');
    if (!episode.encounter_status && !['scheduled', 'confirmed', 'awaiting_payment', 'checked_in'].includes(episode.appointment_status ?? '')) throw conflict('errors.care_episode_transfer_unavailable');
    if (input.targetId === input.actor.id) throw conflict('errors.care_episode_transfer_self');
    if (!(await targetEligible(tx, input.kind, input.targetId, episode.organization_id, episode.branch_id))) throw notFound('errors.care_episode_target_not_eligible');

    const missingDesk = input.kind === 'receptionist' && (!fromId || !activeIds.includes(fromId) ||
      !(await identityRepository.hasActiveIdentity(fromId, episode.organization_id)));
    if (input.resolveMissing) {
      if (!missingDesk || input.kind !== 'receptionist') throw conflict('errors.care_episode_assignment_not_missing');
    } else {
      // assignment_required can describe an unresolved desk assignment while the
      // provider is valid. Check the responsibility relevant to this transfer.
      if (missingDesk) throw conflict('errors.care_episode_assignment_required');
      if (fromId !== input.actor.id) throw forbidden('errors.care_episode_not_responsible');
    }
    await lockUserPermissionRoles(tx, episode.organization_id, input.actor.id);
    const grants = await permissionService.effectivePermissionsInTransaction(tx, input.actor.id, entitlements);
    if (!(await retainsBranchAccess(tx, input.actor.id, episode, grants)) ||
        !(await identityRepository.hasActiveIdentity(input.actor.id, episode.organization_id)) ||
        !canInitiateOffer(grants, input.kind, Boolean(input.resolveMissing))) {
      throw forbidden('errors.care_episode_original_grant_required');
    }

    const created = await tx.$queryRaw<{ id: string; status: string }[]>`
      INSERT INTO care_episode_transfer_offers (
        id, organization_id, episode_id, kind, status, from_user_id, target_user_id, initiated_by_id,
        expected_revision, idempotency_key, reason_category, reason, evidence_reference, expires_at, created_at
      ) VALUES (
        gen_random_uuid(), ${episode.organization_id}::uuid, ${episode.id}::uuid, ${input.kind}::"CareEpisodeTransferKind",
        'pending'::"CareEpisodeTransferStatus", ${fromId}::uuid, ${input.targetId}::uuid, ${input.actor.id}::uuid,
        ${input.expectedRevision}, ${input.idempotencyKey}, ${input.resolveMissing ? 'missing_assignment' : input.reasonCategory},
        ${reason}, ${input.evidenceReference ?? null}, CURRENT_TIMESTAMP + INTERVAL '24 hours', CURRENT_TIMESTAMP
      ) ON CONFLICT (organization_id, episode_id, idempotency_key) DO NOTHING RETURNING id, status::text AS status`;
    if (created[0]) {
      await auditService.recordWithin(tx, {
        organization_id: episode.organization_id, branch_id: episode.branch_id, user_id: input.actor.id,
        action: 'update', entity_type: 'care_episode', entity_id: episode.id,
        description: `care episode ${input.kind} transfer offer created`,
        changes: {
          transfer_offer_id: { before: null, after: created[0].id },
          kind: { before: null, after: input.kind },
          target_user_id: { before: null, after: input.targetId },
          reason_category: { before: null, after: input.resolveMissing ? 'missing_assignment' : input.reasonCategory },
          reason: { before: null, after: reason },
        },
      });
      return { id: created[0].id, status: created[0].status, expires_in_hours: 24 };
    }
    const existing = await tx.$queryRaw<{ id: string; target_user_id: string; kind: string; reason: string; reason_category: string; expected_revision: number; status: string; evidence_reference: string | null }[]>`
      SELECT id, target_user_id, kind::text AS kind, reason, reason_category, expected_revision, status::text AS status, evidence_reference FROM care_episode_transfer_offers
      WHERE organization_id = ${episode.organization_id}::uuid AND episode_id = ${episode.id}::uuid
        AND initiated_by_id = ${input.actor.id}::uuid AND idempotency_key = ${input.idempotencyKey}`;
    if (existing[0]?.target_user_id !== input.targetId || existing[0]?.kind !== input.kind || existing[0]?.reason !== reason || existing[0]?.reason_category !== (input.resolveMissing ? 'missing_assignment' : input.reasonCategory) || existing[0]?.expected_revision !== input.expectedRevision || existing[0]?.evidence_reference !== (input.evidenceReference ?? null)) {
      throw conflict('errors.idempotency_conflict');
    }
    return { id: existing[0].id, status: existing[0].status, expires_in_hours: 24 };
  });
};

export const respondToTransferOffer = async (offerId: string, actor: AssignmentActor, decision: 'accept' | 'reject' | 'withdraw') => {
  const entitlements = await entitlementService.resolve(actor.organization_id);
  const outcome = await repo.transaction(async (tx) => {
    const found = await tx.$queryRaw<{ episode_id: string }[]>`
      SELECT episode_id FROM care_episode_transfer_offers WHERE id = ${offerId}::uuid AND organization_id = ${actor.organization_id}::uuid`;
    if (!found[0]) throw notFound('errors.care_episode_transfer_not_found');
    if (!(await lockCareEpisode(tx, found[0].episode_id))) throw notFound('errors.care_episode_transfer_not_found');
    const episodes = await tx.$queryRaw<Episode[]>`
      SELECT ce.id, ce.organization_id, ce.branch_id, COALESCE(e.patient_id, a.patient_id)::uuid AS patient_id, ce.revision, ce.status::text AS status,
        ce.responsible_provider_id, ce.responsible_receptionist_id, ce.booked_provider_id,
        ce.appointment_id, ce.encounter_id, e.status::text AS encounter_status, a.status::text AS appointment_status
      FROM care_episodes ce LEFT JOIN encounters e ON e.id = ce.encounter_id LEFT JOIN appointments a ON a.id = ce.appointment_id
      WHERE ce.id = ${found[0].episode_id}::uuid`;
    const episode = episodes[0];
    if (!episode || !worksIn(episode.branch_id)) throw notFound('errors.care_episode_transfer_not_found');
    const offers = await tx.$queryRaw<{
      id: string; kind: TransferKind; status: string; from_user_id: string | null; target_user_id: string; initiated_by_id: string;
      expected_revision: number; expires_at: Date; reason: string; reason_category: string; evidence_reference: string | null; initiator_active: boolean;
    }[]>`SELECT o.id, o.kind::text AS kind, o.status::text AS status, o.from_user_id, o.target_user_id, o.initiated_by_id,
      o.expected_revision, o.expires_at, o.reason, o.reason_category, o.evidence_reference,
      EXISTS (SELECT 1 FROM users u
        WHERE u.id = o.initiated_by_id AND u.organization_id = o.organization_id AND u.status = 'active') AS initiator_active
      FROM care_episode_transfer_offers o WHERE o.id = ${offerId}::uuid FOR UPDATE`;
    const offer = offers[0];
    if (!offer) throw notFound('errors.care_episode_transfer_not_found');
    if (CARE_EPISODE_POLICY_MODE !== 'strict' && offer.reason_category !== 'missing_assignment') throw conflict('errors.care_episode_policy_inactive');
    if (offer.reason_category === 'missing_assignment' &&
        (offer.kind !== 'receptionist' || !offer.evidence_reference?.trim() || offer.initiated_by_id === offer.target_user_id)) {
      throw conflict('errors.care_episode_transfer_unavailable');
    }
    if (decision === 'withdraw' ? offer.initiated_by_id !== actor.id : offer.target_user_id !== actor.id) throw forbidden('errors.care_episode_transfer_not_for_you');
    if (offer.status !== 'pending') throw conflict('errors.care_episode_transfer_unavailable');
    const lockedActiveIds = await lockActiveEpisodeMembers(
      tx,
      episode.organization_id,
      decision === 'accept'
        ? [actor.id, offer.initiated_by_id, ...(offer.reason_category === 'missing_assignment' && episode.responsible_receptionist_id ? [episode.responsible_receptionist_id] : [])]
        : [actor.id],
    );
    if (decision === 'accept' && !lockedActiveIds.includes(actor.id)) throw forbidden('errors.care_episode_target_not_eligible');
    if (decision !== 'accept' && !lockedActiveIds.includes(actor.id)) throw forbidden('errors.account_inactive');
    for (const userId of [...new Set(decision === 'accept' ? [actor.id, offer.initiated_by_id] : [actor.id])].sort()) {
      await lockUserPermissionRoles(tx, episode.organization_id, userId);
    }
    const grants = await permissionService.effectivePermissionsInTransaction(tx, actor.id, entitlements);
    const responseGrant = decision !== 'withdraw' ? 'accept_transfer'
      : offer.reason_category === 'missing_assignment' ? 'resolve_assignment' : offer.kind === 'provider' ? 'transfer' : 'handover_desk';
    if (!(await retainsBranchAccess(tx, actor.id, episode, grants)) ||
        !(await identityRepository.hasActiveIdentity(actor.id, episode.organization_id)) ||
        !grants.some((grant) => grant.resource === 'care_episodes' && grant.action === responseGrant)) {
      throw forbidden('errors.care_episode_original_grant_required');
    }
    if (offer.expires_at <= new Date()) {
      await tx.$executeRaw`UPDATE care_episode_transfer_offers SET status = 'expired', responded_at = CURRENT_TIMESTAMP WHERE id = ${offer.id}::uuid`;
      await auditService.recordWithin(tx, {
        organization_id: episode.organization_id, branch_id: episode.branch_id, user_id: actor.id,
        action: 'update', entity_type: 'care_episode', entity_id: episode.id,
        description: 'care episode transfer offer expired',
        changes: { transfer_offer_id: { before: offer.id, after: offer.id }, status: { before: 'pending', after: 'expired' } },
      });
      return { result: { id: offer.id, status: 'expired' }, notificationRecipients: [] as string[] };
    }
    if (decision === 'accept' && offer.reason_category === 'missing_assignment') {
      const deskId = episode.responsible_receptionist_id;
      const deskAssignmentStillMissing = !deskId || !lockedActiveIds.includes(deskId) ||
        !(await identityRepository.hasActiveIdentity(deskId, episode.organization_id));
      if (!deskAssignmentStillMissing) throw conflict('errors.stale_update');
    }
    if (decision !== 'accept') {
      await tx.$executeRaw`UPDATE care_episode_transfer_offers SET status = ${decision === 'reject' ? 'rejected' : 'withdrawn'}::"CareEpisodeTransferStatus", responded_at = CURRENT_TIMESTAMP WHERE id = ${offer.id}::uuid`;
      await auditService.recordWithin(tx, {
        organization_id: episode.organization_id, branch_id: episode.branch_id, user_id: actor.id,
        action: 'update', entity_type: 'care_episode', entity_id: episode.id,
        description: `care episode transfer offer ${decision === 'reject' ? 'rejected' : 'withdrawn'}`,
        changes: { transfer_offer_id: { before: offer.id, after: offer.id }, status: { before: 'pending', after: decision === 'reject' ? 'rejected' : 'withdrawn' } },
      });
      return { result: { id: offer.id, status: decision === 'reject' ? 'rejected' : 'withdrawn' }, notificationRecipients: [] as string[] };
    }
    const initiatorGrants = await permissionService.effectivePermissionsInTransaction(tx, offer.initiated_by_id, entitlements);
    if (!lockedActiveIds.includes(offer.initiated_by_id) || !offer.initiator_active ||
        !(await retainsBranchAccess(tx, offer.initiated_by_id, episode, initiatorGrants)) ||
        !(await identityRepository.hasActiveIdentity(offer.initiated_by_id, episode.organization_id)) ||
        !canInitiateOffer(initiatorGrants, offer.kind, offer.reason_category === 'missing_assignment')) {
      await tx.$executeRaw`UPDATE care_episode_transfer_offers SET status = 'invalidated', responded_at = CURRENT_TIMESTAMP WHERE id = ${offer.id}::uuid`;
      await auditService.recordWithin(tx, {
        organization_id: episode.organization_id, branch_id: episode.branch_id, user_id: actor.id,
        action: 'update', entity_type: 'care_episode', entity_id: episode.id,
        description: 'care episode transfer offer invalidated',
        changes: { transfer_offer_id: { before: offer.id, after: offer.id }, status: { before: 'pending', after: 'invalidated' } },
      });
      return { result: { id: offer.id, status: 'invalidated' }, notificationRecipients: [] as string[] };
    }
    if (offer.expected_revision !== episode.revision || episode.status === 'closed') throw conflict('errors.stale_update');
    if (episode.encounter_status && episode.encounter_status !== 'in_progress') throw conflict('errors.care_episode_transfer_unavailable');
    if (!episode.encounter_status && !['scheduled', 'confirmed', 'awaiting_payment', 'checked_in'].includes(episode.appointment_status ?? '')) throw conflict('errors.care_episode_transfer_unavailable');
    if (!(await targetEligible(tx, offer.kind, actor.id, episode.organization_id, episode.branch_id))) throw forbidden('errors.care_episode_target_not_eligible');

    const revision = episode.revision + 1;
    if (offer.kind === 'provider') {
      await tx.$executeRaw`UPDATE care_episodes SET responsible_provider_id = ${actor.id}::uuid, revision = ${revision}, status = CASE WHEN responsible_receptionist_id IS NULL THEN 'assignment_required'::"CareEpisodeStatus" ELSE 'active'::"CareEpisodeStatus" END, updated_at = CURRENT_TIMESTAMP WHERE id = ${episode.id}::uuid AND revision = ${episode.revision}`;
      if (episode.encounter_id) await tx.$executeRaw`UPDATE encounters SET provider_id = ${actor.id}::uuid, updated_at = CURRENT_TIMESTAMP WHERE id = ${episode.encounter_id}::uuid`;
      if (episode.appointment_id) await tx.$executeRaw`UPDATE appointments SET provider_id = ${actor.id}::uuid, updated_at = CURRENT_TIMESTAMP WHERE id = ${episode.appointment_id}::uuid`;
    } else {
      await tx.$executeRaw`UPDATE care_episodes SET responsible_receptionist_id = ${actor.id}::uuid, revision = ${revision}, status = 'active', updated_at = CURRENT_TIMESTAMP WHERE id = ${episode.id}::uuid AND revision = ${episode.revision}`;
    }
    await tx.$executeRaw`
      INSERT INTO care_episode_assignment_history (
        id, organization_id, episode_id, mode, actor_id, receptionist_before_id, receptionist_after_id,
        provider_before_id, provider_after_id, responsibility_revision, reason_category, reason, evidence_reference, offer_id, created_at
      ) VALUES (
        gen_random_uuid(), ${episode.organization_id}::uuid, ${episode.id}::uuid,
        ${offer.kind === 'provider' ? 'provider_transfer' : offer.reason_category === 'missing_assignment' ? 'missing_assignment_resolution' : 'desk_handover'}::"CareEpisodeAssignmentMode",
        ${actor.id}::uuid, ${episode.responsible_receptionist_id}::uuid,
        ${offer.kind === 'receptionist' ? actor.id : episode.responsible_receptionist_id}::uuid,
        ${episode.responsible_provider_id}::uuid, ${offer.kind === 'provider' ? actor.id : episode.responsible_provider_id}::uuid,
        ${revision}, ${offer.reason_category}, ${offer.reason}, ${offer.evidence_reference}, ${offer.id}::uuid, CURRENT_TIMESTAMP
      )`;
    await tx.$executeRaw`UPDATE care_episode_transfer_offers SET status = 'accepted', responded_at = CURRENT_TIMESTAMP WHERE id = ${offer.id}::uuid`;
    await tx.$executeRaw`UPDATE care_episode_transfer_offers SET status = 'invalidated', responded_at = CURRENT_TIMESTAMP WHERE episode_id = ${episode.id}::uuid AND id <> ${offer.id}::uuid AND status = 'pending'`;
    await tx.$executeRaw`UPDATE care_financial_requests SET status = 'invalidated', updated_at = CURRENT_TIMESTAMP WHERE (episode_id = ${episode.id}::uuid OR target_episode_id = ${episode.id}::uuid) AND status = 'pending'`;
    if (episode.encounter_id) await tx.$executeRaw`UPDATE procedure_return_requests SET status = 'invalidated', updated_at = CURRENT_TIMESTAMP WHERE status = 'requested' AND expected_episode_revision IS NOT NULL AND procedure_id IN (SELECT id FROM procedures WHERE encounter_id = ${episode.encounter_id}::uuid)`;
    if (episode.encounter_id) await tx.$executeRaw`UPDATE additional_cost_requests SET status = 'invalidated' WHERE expected_episode_revision IS NOT NULL AND status IN ('pending_patient_consent', 'pending_financial_approval') AND encounter_id = ${episode.encounter_id}::uuid`;
    await tx.$executeRaw`UPDATE invoice_discount_requests SET status = 'invalidated' WHERE status = 'requested' AND expected_episode_revision IS NOT NULL AND invoice_id IN (SELECT id FROM invoices WHERE (${episode.encounter_id}::uuid IS NOT NULL AND encounter_id = ${episode.encounter_id}::uuid) OR (${episode.appointment_id}::uuid IS NOT NULL AND appointment_id = ${episode.appointment_id}::uuid))`;
    await auditService.recordWithin(tx, {
      organization_id: episode.organization_id, branch_id: episode.branch_id, user_id: actor.id,
      action: 'update', entity_type: 'care_episode', entity_id: episode.id,
      description: 'care episode transfer offer accepted',
      changes: {
        transfer_offer_id: { before: offer.id, after: offer.id },
        status: { before: 'pending', after: 'accepted' },
        responsibility_revision: { before: episode.revision, after: revision },
        ...(offer.kind === 'provider'
          ? { responsible_provider_id: { before: episode.responsible_provider_id, after: actor.id } }
          : { responsible_receptionist_id: { before: episode.responsible_receptionist_id, after: actor.id } }),
      },
    });
    const notificationRecipients = await createResponsibilityChangedNotifications(tx, episode, actor.id, episode.encounter_id, revision);
    return {
      result: { id: offer.id, status: 'accepted', episode_id: episode.id, revision }, notificationRecipients,
      cacheContext: { organization_id: episode.organization_id, branch_id: episode.branch_id, patient_id: episode.patient_id },
    };
  });
  await invalidateResponsibilityNotificationCounts(actor.organization_id, outcome.notificationRecipients);
  if (outcome.result.status === 'accepted' && outcome.cacheContext) await invalidateResponsibilityCaches(outcome.cacheContext);
  return outcome.result;
};
