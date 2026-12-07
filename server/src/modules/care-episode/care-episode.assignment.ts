import { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { CARE_EPISODE_POLICY_MODE } from '../../config/env';
import { conflict, forbidden, notFound } from '../../shared/errors';
import * as permissionService from '../permission/permission.service';
import * as auditService from '../audit/audit.service';
import * as identityRepository from '../identity/identity.repository';
import { lockCareEpisode, lockCareEpisodeByParent } from './care-episode.lock';

export type TransferKind = 'provider' | 'receptionist';
export interface AssignmentActor { id: string; organization_id: string }
export type AssignmentParent = { type: 'appointment' | 'encounter'; id: string };
type Episode = {
  id: string; organization_id: string; branch_id: string; revision: number; status: 'active' | 'assignment_required' | 'closed';
  responsible_provider_id: string; responsible_receptionist_id: string | null; booked_provider_id: string;
  appointment_id: string | null; encounter_id: string | null; encounter_status: string | null; appointment_status: string | null;
};

const requireStrict = () => { if (CARE_EPISODE_POLICY_MODE !== 'strict') throw conflict('errors.care_episode_policy_inactive'); };

const episodeByParent = async (tx: Prisma.TransactionClient, parent: { type: 'appointment' | 'encounter'; id: string }, orgId: string, lock = false) => {
  const column = parent.type === 'appointment' ? 'appointment_id' : 'encounter_id';
  if (lock && !(await lockCareEpisodeByParent(tx, parent, orgId))) return null;
  const rows = await tx.$queryRaw<Episode[]>`
    SELECT ce.id, ce.organization_id, ce.branch_id, ce.revision, ce.status::text AS status,
      ce.responsible_provider_id, ce.responsible_receptionist_id, ce.booked_provider_id,
      ce.appointment_id, ce.encounter_id, e.status::text AS encounter_status, a.status::text AS appointment_status
    FROM care_episodes ce LEFT JOIN encounters e ON e.id = ce.encounter_id LEFT JOIN appointments a ON a.id = ce.appointment_id
    WHERE ce.organization_id = ${orgId}::uuid AND ${Prisma.raw(`ce.${column}`)} = ${parent.id}::uuid`;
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

const parentEpisode = async (parent: AssignmentParent, actor: AssignmentActor) => prisma.careEpisode.findFirst({
  where: { organization_id: actor.organization_id, ...(parent.type === 'appointment' ? { appointment_id: parent.id } : { encounter_id: parent.id }) },
  include: {
    provider: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
    receptionist: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
    encounter: { select: { status: true, encounter_number: true } },
    appointment: { select: { status: true, start_time: true } },
  },
});

/** Assignment context exposes only the current assignees and pending offers, never clinical encounter content. */
export const getAssignmentContext = async (parent: AssignmentParent, actor: AssignmentActor) => {
  requireStrict();
  const episode = await parentEpisode(parent, actor);
  if (!episode) throw notFound(parent.type === 'appointment' ? 'errors.appointment_not_found' : 'errors.encounter_not_found');
  const deskMembership = episode.responsible_receptionist_id ? await prisma.user.findFirst({
    where: { id: episode.responsible_receptionist_id, organization_id: actor.organization_id, status: 'active' }, select: { id: true },
  }) : null;
  const deskOwnerActive = Boolean(deskMembership && await identityRepository.hasActiveIdentity(deskMembership.id, actor.organization_id));
  const grants = await permissionService.effectivePermissions(actor.id) ?? [];
  const has = (resource: string, action: string) => grants.some((grant) => grant.resource === resource && grant.action === action);
  const isProvider = episode.responsible_provider_id === actor.id;
  const isReceptionist = episode.responsible_receptionist_id === actor.id;
  const assignmentOpen = episode.status !== 'closed' && (episode.encounter
    ? episode.encounter.status === 'in_progress'
    : ['scheduled', 'confirmed', 'awaiting_payment', 'checked_in'].includes(episode.appointment?.status ?? ''));
  if (!isProvider && !isReceptionist && !has('care_episodes', 'resolve_assignment')) throw forbidden('errors.care_episode_not_responsible');
  const offers = await prisma.careEpisodeTransferOffer.findMany({
    where: { organization_id: actor.organization_id, episode_id: episode.id, status: 'pending' },
    select: { id: true, kind: true, status: true, initiated_by_id: true, from_user_id: true, target_user_id: true, reason: true, reason_category: true, expected_revision: true, expires_at: true },
    orderBy: { created_at: 'asc' },
  });
  const history = await prisma.careEpisodeAssignmentHistory.findMany({
    where: { organization_id: actor.organization_id, episode_id: episode.id },
    select: {
      id: true, mode: true, responsibility_revision: true, reason_category: true, reason: true, evidence_reference: true, created_at: true,
      actor: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
      provider_before: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
      provider_after: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
      receptionist_before: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
      receptionist_after: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
    },
    orderBy: [{ responsibility_revision: 'desc' }, { id: 'desc' }], take: 50,
  });
  return {
    episode_id: episode.id, parent_type: parent.type, parent_id: parent.id, branch_id: episode.branch_id, revision: episode.revision, status: episode.status,
    encounter_status: episode.encounter?.status ?? null, appointment_status: episode.appointment?.status ?? null,
    responsible_provider: episode.provider, responsible_receptionist: episode.receptionist,
    pending_offers: offers,
    assignment_history: history,
    capabilities: {
      offer_provider: assignmentOpen && isProvider && has('care_episodes', 'transfer') && has('encounters', 'update'),
      handover_desk: assignmentOpen && isReceptionist && has('care_episodes', 'handover_desk') && has('appointments', 'update'),
      resolve_assignment: assignmentOpen && has('care_episodes', 'resolve_assignment') && !deskOwnerActive,
    },
  };
};

/** Candidate list is branch-bound, active, licensed by role, and minimal for the transfer picker. */
export const listAssignmentTargets = async (parent: AssignmentParent, kind: TransferKind, actor: AssignmentActor) => {
  requireStrict();
  const episode = await parentEpisode(parent, actor);
  if (!episode) throw notFound(parent.type === 'appointment' ? 'errors.appointment_not_found' : 'errors.encounter_not_found');
  const grants = await permissionService.effectivePermissions(actor.id) ?? [];
  const deskMembership = episode.responsible_receptionist_id ? await prisma.user.findFirst({
    where: { id: episode.responsible_receptionist_id, organization_id: actor.organization_id, status: 'active' }, select: { id: true },
  }) : null;
  const deskOwnerActive = Boolean(deskMembership && await identityRepository.hasActiveIdentity(deskMembership.id, actor.organization_id));
  const missingDesk = !deskOwnerActive;
  const requiredCapability = kind === 'provider' ? 'transfer' : missingDesk ? 'resolve_assignment' : 'handover_desk';
  const requiredResource = kind === 'provider' ? 'encounters' : 'appointments';
  const canManageMissing = kind === 'receptionist' && missingDesk && grants.some((grant) => grant.resource === 'care_episodes' && grant.action === 'resolve_assignment');
  if (!grants.some((grant) => grant.resource === 'care_episodes' && grant.action === requiredCapability) ||
      (!canManageMissing && !grants.some((grant) => grant.resource === requiredResource && grant.action === 'update'))) throw forbidden('errors.care_episode_original_grant_required');
  if (!canManageMissing && episode.responsible_provider_id !== actor.id && episode.responsible_receptionist_id !== actor.id) throw forbidden('errors.care_episode_not_responsible');
  if (episode.status === 'closed' || episode.encounter?.status && episode.encounter.status !== 'in_progress' ||
      !episode.encounter && !['scheduled', 'confirmed', 'awaiting_payment', 'checked_in'].includes(episode.appointment?.status ?? '')) throw conflict('errors.care_episode_transfer_unavailable');
  const candidateMemberships = await prisma.user.findMany({
    where: {
      organization_id: actor.organization_id, status: 'active', id: { not: actor.id },
      OR: [{ branch_id: episode.branch_id }, { branches: { some: { branch_id: episode.branch_id } } }],
      ...(kind === 'provider' ? { is_provider: true } : { user_roles: { some: { role: { slug: 'receptionist' } } } }),
    },
    select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true, employee_number: true },
    orderBy: [{ first_name: 'asc' }, { last_name: 'asc' }, { id: 'asc' }],
    take: 100,
  });
  const active = await Promise.all(candidateMemberships.map(async (candidate) =>
    (await identityRepository.hasActiveIdentity(candidate.id, actor.organization_id)) ? candidate : null));
  return active.filter((candidate): candidate is NonNullable<typeof candidate> => candidate !== null);
};

/** Targeted users can review an offer without encounter-read access; the inbox returns no clinical notes or patient demographics. */
export const listMyTransferOffers = async (actor: AssignmentActor) => {
  requireStrict();
  const grants = await permissionService.effectivePermissions(actor.id) ?? [];
  if (!grants.some((grant) => grant.resource === 'care_episodes' && ['accept_transfer', 'transfer', 'handover_desk', 'resolve_assignment'].includes(grant.action))) throw forbidden();
  const rows = await prisma.careEpisodeTransferOffer.findMany({
    where: { organization_id: actor.organization_id, OR: [{ target_user_id: actor.id }, { initiated_by_id: actor.id }],
      created_at: { gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) } },
    include: {
      episode: { select: { id: true, revision: true, status: true, encounter: { select: { id: true, encounter_number: true, status: true } }, appointment: { select: { id: true, start_time: true, status: true } } } },
      from_user: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
      target_user: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
      initiator: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
    },
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }], take: 100,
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
  requireStrict();
  const reason = input.reason.trim();
  if (reason.length < 10 || reason.length > 500) throw conflict('errors.care_episode_reason_required');
  if (input.resolveMissing && !input.evidenceReference?.trim()) throw conflict('errors.care_episode_evidence_required');
  if (!input.resolveMissing) {
    const grants = (await permissionService.effectivePermissions(input.actor.id)) ?? [];
    const requiredResource = input.kind === 'provider' ? 'encounters' : 'appointments';
    if (!grants.some((grant) => grant.resource === requiredResource && grant.action === 'update')) throw forbidden('errors.care_episode_original_grant_required');
  }
  if (!input.encounterId && !input.appointmentId) throw conflict('errors.care_episode_parent_required');
  return prisma.$transaction(async (tx) => {
    const episode = await episodeByParent(tx, input.encounterId ? { type: 'encounter', id: input.encounterId } : { type: 'appointment', id: input.appointmentId! }, input.actor.organization_id, true);
    if (!episode) throw notFound(input.encounterId ? 'errors.encounter_not_found' : 'errors.appointment_not_found');
    if (episode.revision !== input.expectedRevision) throw conflict('errors.stale_update');
    if (episode.status !== 'active' && !(episode.status === 'assignment_required' && (input.resolveMissing || input.kind === 'provider'))) throw conflict('errors.care_episode_transfer_unavailable');
    if (episode.encounter_status && episode.encounter_status !== 'in_progress') throw conflict('errors.care_episode_transfer_unavailable');
    if (!episode.encounter_status && !['scheduled', 'confirmed', 'awaiting_payment', 'checked_in'].includes(episode.appointment_status ?? '')) throw conflict('errors.care_episode_transfer_unavailable');
    if (input.targetId === input.actor.id) throw conflict('errors.care_episode_transfer_self');
    if (!(await targetEligible(tx, input.kind, input.targetId, episode.organization_id, episode.branch_id))) throw notFound('errors.care_episode_target_not_eligible');

    const fromId = input.kind === 'provider' ? episode.responsible_provider_id : episode.responsible_receptionist_id;
    let missingDesk = input.kind === 'receptionist' && !fromId;
    if (input.kind === 'receptionist' && fromId) {
      const current = await tx.$queryRaw<{ active: boolean }[]>`
        SELECT EXISTS (SELECT 1 FROM users u JOIN identities i ON i.id = u.identity_id
          WHERE u.id = ${fromId}::uuid AND u.organization_id = ${episode.organization_id}::uuid AND i.status = 'active') AS active`;
      missingDesk = current[0]?.active !== true;
    }
    if (input.resolveMissing) {
      if (!missingDesk || input.kind !== 'receptionist') throw conflict('errors.care_episode_assignment_not_missing');
    } else {
      // assignment_required can describe an unresolved desk assignment while the
      // provider is valid. Check the responsibility relevant to this transfer.
      if (missingDesk) throw conflict('errors.care_episode_assignment_required');
      if (fromId !== input.actor.id) throw forbidden('errors.care_episode_not_responsible');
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
      WHERE organization_id = ${episode.organization_id}::uuid AND episode_id = ${episode.id}::uuid AND idempotency_key = ${input.idempotencyKey}`;
    if (existing[0]?.target_user_id !== input.targetId || existing[0]?.kind !== input.kind || existing[0]?.reason !== reason || existing[0]?.reason_category !== (input.resolveMissing ? 'missing_assignment' : input.reasonCategory) || existing[0]?.expected_revision !== input.expectedRevision || existing[0]?.evidence_reference !== (input.evidenceReference ?? null)) {
      throw conflict('errors.idempotency_conflict');
    }
    return { id: existing[0].id, status: existing[0].status, expires_in_hours: 24 };
  });
};

export const respondToTransferOffer = async (offerId: string, actor: AssignmentActor, decision: 'accept' | 'reject' | 'withdraw') => {
  requireStrict();
  return prisma.$transaction(async (tx) => {
    const found = await tx.$queryRaw<{ episode_id: string }[]>`
      SELECT episode_id FROM care_episode_transfer_offers WHERE id = ${offerId}::uuid AND organization_id = ${actor.organization_id}::uuid`;
    if (!found[0]) throw notFound('errors.care_episode_transfer_not_found');
    if (!(await lockCareEpisode(tx, found[0].episode_id))) throw notFound('errors.care_episode_transfer_not_found');
    const episodes = await tx.$queryRaw<Episode[]>`
      SELECT ce.id, ce.organization_id, ce.branch_id, ce.revision, ce.status::text AS status,
        ce.responsible_provider_id, ce.responsible_receptionist_id, ce.booked_provider_id,
        ce.appointment_id, ce.encounter_id, e.status::text AS encounter_status, a.status::text AS appointment_status
      FROM care_episodes ce LEFT JOIN encounters e ON e.id = ce.encounter_id LEFT JOIN appointments a ON a.id = ce.appointment_id
      WHERE ce.id = ${found[0].episode_id}::uuid`;
    const episode = episodes[0];
    if (!episode) throw notFound('errors.care_episode_transfer_not_found');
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
    if (offer.status !== 'pending') throw conflict('errors.care_episode_transfer_unavailable');
    if (offer.expires_at <= new Date()) {
      await tx.$executeRaw`UPDATE care_episode_transfer_offers SET status = 'expired', responded_at = CURRENT_TIMESTAMP WHERE id = ${offer.id}::uuid`;
      await auditService.recordWithin(tx, {
        organization_id: episode.organization_id, branch_id: episode.branch_id, user_id: actor.id,
        action: 'update', entity_type: 'care_episode', entity_id: episode.id,
        description: 'care episode transfer offer expired',
        changes: { transfer_offer_id: { before: offer.id, after: offer.id }, status: { before: 'pending', after: 'expired' } },
      });
      return { id: offer.id, status: 'expired' };
    }
    if (decision === 'withdraw' ? offer.initiated_by_id !== actor.id : offer.target_user_id !== actor.id) throw forbidden('errors.care_episode_transfer_not_for_you');
    if (decision !== 'accept') {
      await tx.$executeRaw`UPDATE care_episode_transfer_offers SET status = ${decision === 'reject' ? 'rejected' : 'withdrawn'}::"CareEpisodeTransferStatus", responded_at = CURRENT_TIMESTAMP WHERE id = ${offer.id}::uuid`;
      await auditService.recordWithin(tx, {
        organization_id: episode.organization_id, branch_id: episode.branch_id, user_id: actor.id,
        action: 'update', entity_type: 'care_episode', entity_id: episode.id,
        description: `care episode transfer offer ${decision === 'reject' ? 'rejected' : 'withdrawn'}`,
        changes: { transfer_offer_id: { before: offer.id, after: offer.id }, status: { before: 'pending', after: decision === 'reject' ? 'rejected' : 'withdrawn' } },
      });
      return { id: offer.id, status: decision === 'reject' ? 'rejected' : 'withdrawn' };
    }
    if (!offer.initiator_active || !(await identityRepository.hasActiveIdentity(offer.initiated_by_id, episode.organization_id))) {
      await tx.$executeRaw`UPDATE care_episode_transfer_offers SET status = 'invalidated', responded_at = CURRENT_TIMESTAMP WHERE id = ${offer.id}::uuid`;
      await auditService.recordWithin(tx, {
        organization_id: episode.organization_id, branch_id: episode.branch_id, user_id: actor.id,
        action: 'update', entity_type: 'care_episode', entity_id: episode.id,
        description: 'care episode transfer offer invalidated',
        changes: { transfer_offer_id: { before: offer.id, after: offer.id }, status: { before: 'pending', after: 'invalidated' } },
      });
      return { id: offer.id, status: 'invalidated' };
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
        gen_random_uuid(), ${episode.organization_id}::uuid, ${episode.id}::uuid, ${offer.kind === 'provider' ? 'provider_transfer' : 'desk_handover'}::"CareEpisodeAssignmentMode",
        ${actor.id}::uuid, ${episode.responsible_receptionist_id}::uuid,
        ${offer.kind === 'receptionist' ? actor.id : episode.responsible_receptionist_id}::uuid,
        ${episode.responsible_provider_id}::uuid, ${offer.kind === 'provider' ? actor.id : episode.responsible_provider_id}::uuid,
        ${revision}, ${offer.reason_category}, ${offer.reason}, ${offer.evidence_reference}, ${offer.id}::uuid, CURRENT_TIMESTAMP
      )`;
    await tx.$executeRaw`UPDATE care_episode_transfer_offers SET status = 'accepted', responded_at = CURRENT_TIMESTAMP WHERE id = ${offer.id}::uuid`;
    await tx.$executeRaw`UPDATE care_episode_transfer_offers SET status = 'invalidated', responded_at = CURRENT_TIMESTAMP WHERE episode_id = ${episode.id}::uuid AND id <> ${offer.id}::uuid AND status = 'pending'`;
    await tx.$executeRaw`UPDATE care_financial_requests SET status = 'invalidated', updated_at = CURRENT_TIMESTAMP WHERE episode_id = ${episode.id}::uuid AND status = 'pending'`;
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
    return { id: offer.id, status: 'accepted', episode_id: episode.id, revision };
  });
};
