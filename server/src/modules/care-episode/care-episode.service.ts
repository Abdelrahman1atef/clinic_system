import type { Prisma } from '@prisma/client';
import { CARE_EPISODE_POLICY_MODE } from '../../config/env';
import { conflict, forbidden, notFound } from '../../shared/errors';
import * as auditService from '../audit/audit.service';
import * as identityRepository from '../identity/identity.repository';
import * as permissionService from '../permission/permission.service';
import * as entitlementService from '../entitlement/entitlement.service';
import { createResponsibilityChangedNotifications, invalidateResponsibilityNotificationCounts } from './care-episode.notifications';
import { invalidateResponsibilityCaches } from './care-episode.cache';
import { lockActiveEpisodeMember, lockCareEpisodeByParent, lockUserPermissionRoles } from './care-episode.lock';
import * as repo from './care-episode.repository';

export interface Actor { id: string; organization_id: string; branch_id: string }

export const policyStatus = () => ({ strict: CARE_EPISODE_POLICY_MODE === 'strict' });

type ContextRow = {
  id: string;
  organization_id: string;
  branch_id: string;
  patient_id: string;
  revision: number;
  status: 'active' | 'assignment_required' | 'closed';
  responsible_provider_id: string;
  responsible_receptionist_id: string | null;
  appointment_status: string | null;
  encounter_status: string | null;
};

const canReadAndUpdateVisits = (grants: readonly permissionService.EffectivePermission[]) =>
  grants.some((grant) => grant.resource === 'encounters' && grant.action === 'read') &&
  grants.some((grant) => grant.resource === 'encounters' && grant.action === 'update');

const eligibleProvider = async (tx: Prisma.TransactionClient, actor: Actor, branchId: string) => {
  const membership = await tx.user.findFirst({
    where: {
      id: actor.id, organization_id: actor.organization_id, is_provider: true, status: 'active',
      OR: [{ branch_id: branchId }, { branches: { some: { organization_id: actor.organization_id, branch_id: branchId } } }],
    },
    select: { id: true },
  });
  return membership != null && identityRepository.hasActiveIdentity(actor.id, actor.organization_id);
};

export const discoverTakeovers = async (actor: Actor) => {
  if (CARE_EPISODE_POLICY_MODE !== 'strict') throw conflict('errors.care_episode_policy_inactive');
  const grants = await permissionService.effectivePermissions(actor.id) ?? [];
  if (!canReadAndUpdateVisits(grants)) {
    throw forbidden('errors.care_episode_original_grant_required');
  }
  return repo.transaction(async (tx) => {
    if (!(await eligibleProvider(tx, actor, actor.branch_id))) throw forbidden('errors.care_episode_original_grant_required');
    const visits = await repo.activeTakeoverVisits(actor.organization_id, actor.branch_id, actor.id, tx);
    await auditService.recordWithin(tx, {
      organization_id: actor.organization_id, branch_id: actor.branch_id, user_id: actor.id,
      action: 'read', entity_type: 'branch', entity_id: actor.branch_id,
      description: 'active visits for emergency takeover viewed', changes: null,
    });
    return visits.flatMap(({ encounter, provider }) => encounter ? [{
      encounter_id: encounter.id, encounter_number: encounter.encounter_number, provider,
    }] : []);
  });
};

const episodeContext = async (tx: Prisma.TransactionClient, encounterId: string, organizationId: string, lock = false) => {
  if (lock && !(await lockCareEpisodeByParent(tx, { type: 'encounter', id: encounterId }, organizationId))) return null;
  const rows = lock
    ? await tx.$queryRaw<ContextRow[]>`
    SELECT ce.id, ce.organization_id, ce.branch_id, e.patient_id, ce.revision, ce.status::text AS status, ce.responsible_provider_id, ce.responsible_receptionist_id,
      a.status::text AS appointment_status, e.status::text AS encounter_status
    FROM care_episodes ce JOIN encounters e ON e.id = ce.encounter_id
    LEFT JOIN appointments a ON a.id = ce.appointment_id
    WHERE ce.organization_id = ${organizationId}::uuid AND ce.encounter_id = ${encounterId}::uuid
    FOR UPDATE OF e`
    : await tx.$queryRaw<ContextRow[]>`
    SELECT ce.id, ce.organization_id, ce.branch_id, e.patient_id, ce.revision, ce.status::text AS status, ce.responsible_provider_id, ce.responsible_receptionist_id,
      a.status::text AS appointment_status, e.status::text AS encounter_status
    FROM care_episodes ce JOIN encounters e ON e.id = ce.encounter_id
    LEFT JOIN appointments a ON a.id = ce.appointment_id
    WHERE ce.organization_id = ${organizationId}::uuid AND ce.encounter_id = ${encounterId}::uuid`;
  return rows[0] ?? null;
};

/** Minimal discovery data only. Full visit content still uses its existing read scope. */
export const takeoverContext = async (encounterId: string, actor: Actor) => {
  if (CARE_EPISODE_POLICY_MODE !== 'strict') throw conflict('errors.care_episode_policy_inactive');
  const grants = await permissionService.effectivePermissions(actor.id) ?? [];
  if (!canReadAndUpdateVisits(grants)) throw forbidden('errors.care_episode_original_grant_required');
  return repo.transaction(async (tx) => {
    const episode = await episodeContext(tx, encounterId, actor.organization_id);
    if (!episode) throw notFound('errors.encounter_not_found');
    if (!(await eligibleProvider(tx, actor, episode.branch_id))) throw notFound('errors.encounter_not_found');
    await auditService.recordWithin(tx, {
      organization_id: actor.organization_id, branch_id: episode.branch_id, user_id: actor.id,
      action: 'read', entity_type: 'care_episode', entity_id: episode.id,
      description: 'care episode emergency takeover context viewed', changes: null,
    });
    return {
      episode_id: episode.id,
      encounter_id: encounterId,
      branch_id: episode.branch_id,
      revision: episode.revision,
      responsible_provider_id: episode.responsible_provider_id,
      appointment_status: episode.appointment_status,
      encounter_status: episode.encounter_status,
      can_take_over: episode.status !== 'closed' && episode.encounter_status === 'in_progress' && episode.responsible_provider_id !== actor.id,
    };
  });
};

export const emergencyTakeover = async (
  encounterId: string,
  actor: Actor,
  expectedRevision: number,
  reason: string,
  confirmed: boolean,
  idempotencyKey: string,
) => {
  if (CARE_EPISODE_POLICY_MODE !== 'strict') throw conflict('errors.care_episode_policy_inactive');
  const safeReason = reason.trim();
  if (!confirmed) throw conflict('errors.care_episode_takeover_confirmation_required');
  if (safeReason.length < 10 || safeReason.length > 500) throw conflict('errors.care_episode_takeover_reason_required');
  const entitlements = await entitlementService.resolve(actor.organization_id);
  const outcome = await repo.transaction(async (tx) => {
    const episode = await episodeContext(tx, encounterId, actor.organization_id, true);
    if (!episode) throw notFound('errors.encounter_not_found');
    if (!(await lockActiveEpisodeMember(tx, actor.organization_id, actor.id))) throw notFound('errors.encounter_not_found');
    if (!(await eligibleProvider(tx, actor, episode.branch_id))) throw notFound('errors.encounter_not_found');
    await lockUserPermissionRoles(tx, actor.organization_id, actor.id);
    const grants = await permissionService.effectivePermissionsInTransaction(tx, actor.id, entitlements);
    if (!grants.some((grant) => grant.resource === 'care_episodes' && grant.action === 'takeover') || !canReadAndUpdateVisits(grants)) {
      throw forbidden('errors.care_episode_original_grant_required');
    }
    const prior = await tx.$queryRaw<{
      mode: string; episode_id: string; actor_id: string; provider_after_id: string | null; responsibility_revision: number; reason: string | null;
    }[]>`
      SELECT h.mode::text AS mode, h.episode_id, h.actor_id, h.provider_after_id, h.responsibility_revision, h.reason
      FROM care_episode_assignment_history h
      WHERE h.organization_id = ${actor.organization_id}::uuid AND h.episode_id = ${episode.id}::uuid AND h.idempotency_key = ${idempotencyKey}
      LIMIT 1`;
    if (prior[0]) {
      if (prior[0].mode !== 'emergency_takeover' || prior[0].actor_id !== actor.id || prior[0].provider_after_id !== actor.id || prior[0].reason !== safeReason || prior[0].responsibility_revision !== expectedRevision + 1) {
        throw conflict('errors.idempotency_conflict');
      }
      return {
        result: { episode_id: episode.id, encounter_id: encounterId, responsible_provider_id: actor.id, revision: prior[0].responsibility_revision },
        notificationRecipients: [],
        cacheContext: { organization_id: episode.organization_id, branch_id: episode.branch_id, patient_id: episode.patient_id },
      };
    }
    if (episode.status === 'closed' || episode.encounter_status !== 'in_progress') throw conflict('errors.care_episode_takeover_unavailable');
    if (episode.responsible_provider_id === actor.id) throw conflict('errors.care_episode_takeover_self');
    if (episode.revision !== expectedRevision) throw conflict('errors.stale_update');

    const changed = await tx.$executeRaw`
      UPDATE care_episodes SET responsible_provider_id = ${actor.id}::uuid, revision = revision + 1, updated_at = CURRENT_TIMESTAMP
      WHERE id = ${episode.id}::uuid AND revision = ${expectedRevision}`;
    if (changed !== 1) throw conflict('errors.stale_update');
    await tx.$executeRaw`UPDATE encounters SET provider_id = ${actor.id}::uuid, updated_at = CURRENT_TIMESTAMP WHERE id = ${encounterId}::uuid`;
    await tx.$executeRaw`
      UPDATE appointments SET provider_id = ${actor.id}::uuid, updated_at = CURRENT_TIMESTAMP
      WHERE id = (SELECT appointment_id FROM care_episodes WHERE id = ${episode.id}::uuid)`;
    await tx.$executeRaw`
      INSERT INTO care_episode_assignment_history (
        id, organization_id, episode_id, mode, actor_id, provider_before_id, provider_after_id,
        responsibility_revision, reason_category, reason, idempotency_key, created_at
      ) VALUES (
        gen_random_uuid(), ${actor.organization_id}::uuid, ${episode.id}::uuid,
        'emergency_takeover'::"CareEpisodeAssignmentMode", ${actor.id}::uuid,
        ${episode.responsible_provider_id}::uuid, ${actor.id}::uuid, ${expectedRevision + 1},
        'emergency', ${safeReason}, ${idempotencyKey}, CURRENT_TIMESTAMP
      )`;
    await tx.$executeRaw`
      UPDATE care_financial_requests SET status = 'invalidated', updated_at = CURRENT_TIMESTAMP
      WHERE (episode_id = ${episode.id}::uuid OR target_episode_id = ${episode.id}::uuid) AND status = 'pending'`;
    await tx.$executeRaw`UPDATE procedure_return_requests SET status = 'invalidated', updated_at = CURRENT_TIMESTAMP WHERE status = 'requested' AND expected_episode_revision IS NOT NULL AND procedure_id IN (SELECT id FROM procedures WHERE encounter_id = ${encounterId}::uuid)`;
    await tx.$executeRaw`UPDATE invoice_discount_requests SET status = 'invalidated' WHERE status = 'requested' AND expected_episode_revision IS NOT NULL AND invoice_id IN (SELECT id FROM invoices WHERE encounter_id = ${encounterId}::uuid OR appointment_id IN (SELECT appointment_id FROM encounters WHERE id = ${encounterId}::uuid AND appointment_id IS NOT NULL))`;
    await tx.$executeRaw`UPDATE additional_cost_requests SET status = 'invalidated' WHERE expected_episode_revision IS NOT NULL AND status IN ('pending_patient_consent', 'pending_financial_approval') AND encounter_id = ${encounterId}::uuid`;
    await tx.$executeRaw`
      UPDATE care_episode_transfer_offers SET status = 'invalidated', responded_at = CURRENT_TIMESTAMP
      WHERE episode_id = ${episode.id}::uuid AND status = 'pending'`;
    await auditService.recordWithin(tx, {
      organization_id: actor.organization_id, branch_id: episode.branch_id, user_id: actor.id,
      action: 'update', entity_type: 'care_episode', entity_id: episode.id,
      description: 'care episode emergency takeover',
      changes: {
        responsible_provider_id: { before: episode.responsible_provider_id, after: actor.id },
        responsibility_revision: { before: expectedRevision, after: expectedRevision + 1 },
        reason: { before: null, after: safeReason },
      },
    });
    const notificationRecipients = await createResponsibilityChangedNotifications(tx, episode, actor.id, encounterId, expectedRevision + 1);
    return {
      result: { episode_id: episode.id, encounter_id: encounterId, responsible_provider_id: actor.id, revision: expectedRevision + 1 },
      notificationRecipients,
      cacheContext: { organization_id: episode.organization_id, branch_id: episode.branch_id, patient_id: episode.patient_id },
    };
  });
  await invalidateResponsibilityNotificationCounts(actor.organization_id, outcome.notificationRecipients);
  await invalidateResponsibilityCaches(outcome.cacheContext);
  return outcome.result;
};
