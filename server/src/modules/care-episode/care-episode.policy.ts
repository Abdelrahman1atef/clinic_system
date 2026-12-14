import type { Prisma } from '@prisma/client';
import { CARE_EPISODE_POLICY_MODE } from '../../config/env';
import { conflict, forbidden } from '../../shared/errors';
import { lockActiveEpisodeMember, lockUserPermissionRoles } from './care-episode.lock';
import * as repo from './care-episode.repository';
import { effectivePermissionsInTransaction } from '../permission/permission.service';
import { resolve, type Entitlements } from '../entitlement/entitlement.service';

export interface CareEpisodeActor {
  id: string;
  organization_id: string;
}

/** Read the current grants and branch membership after locking the member and their roles. */
export const financialGrantsInBranch = async (
  tx: Prisma.TransactionClient, userId: string, organizationId: string, branchId: string, entitlements: Entitlements,
) => {
  const grants = await effectivePermissionsInTransaction(tx, userId, entitlements);
  if (grants.some(({ resource, action }) => resource === 'branches' && action === 'access_all')) return grants;
  return await repo.memberWorksInBranch(tx, userId, organizationId, branchId) ? grants : [];
};

type EpisodeAuthority = {
  status: string;
  responsible_provider_id: string;
  responsible_receptionist_id: string | null;
};

const episodeFor = (field: 'appointment_id' | 'encounter_id', id: string, organizationId: string, tx?: Prisma.TransactionClient) =>
  repo.episodeAuthority(field, id, organizationId, tx);

/** A session can be revoked after middleware authorization but before a queued write commits. */
const assertActorActive = async (actor: CareEpisodeActor, tx?: Prisma.TransactionClient) => {
  if (tx && !(await lockActiveEpisodeMember(tx, actor.organization_id, actor.id))) throw forbidden('errors.account_inactive');
};

const assertProviderResponsible = async (episode: EpisodeAuthority | null, actor: CareEpisodeActor) => {
  if (CARE_EPISODE_POLICY_MODE === 'legacy') return;
  if (!episode) throw conflict('errors.care_episode_assignment_required');
  if (episode.status === 'closed') throw conflict('errors.care_episode_closed');
  if (episode.responsible_provider_id !== actor.id) throw forbidden('errors.care_episode_not_responsible');
};

export const assertAppointmentProviderResponsible = async (appointmentId: string, actor: CareEpisodeActor, tx?: Prisma.TransactionClient) => {
  if (CARE_EPISODE_POLICY_MODE === 'legacy') return;
  await assertActorActive(actor, tx);
  await assertProviderResponsible(await episodeFor('appointment_id', appointmentId, actor.organization_id, tx), actor);
};

/** Intake can be recorded by either assigned member of the appointment's active care team. */
export const assertAppointmentTeamResponsible = async (appointmentId: string, actor: CareEpisodeActor, tx?: Prisma.TransactionClient) => {
  if (CARE_EPISODE_POLICY_MODE === 'legacy') return;
  await assertActorActive(actor, tx);
  const episode = await episodeFor('appointment_id', appointmentId, actor.organization_id, tx);
  if (!episode) throw conflict('errors.care_episode_assignment_required');
  if (episode.status === 'closed') throw conflict('errors.care_episode_closed');
  if (episode.responsible_provider_id !== actor.id && episode.responsible_receptionist_id !== actor.id) {
    throw forbidden('errors.care_episode_not_responsible');
  }
};

/** A payment event may perform only the bounded waiting-room transition, never clinical work. */
export const assertAppointmentOpenForSystemTransition = async (appointmentId: string, organizationId: string, tx?: Prisma.TransactionClient) => {
  if (CARE_EPISODE_POLICY_MODE === 'legacy') return;
  const episode = await episodeFor('appointment_id', appointmentId, organizationId, tx);
  if (!episode) throw conflict('errors.care_episode_assignment_required');
  if (episode.status === 'closed') throw conflict('errors.care_episode_closed');
};

export const assertEncounterProviderResponsible = async (encounterId: string, actor: CareEpisodeActor, tx?: Prisma.TransactionClient) => {
  if (CARE_EPISODE_POLICY_MODE === 'legacy') return;
  await assertActorActive(actor, tx);
  await assertProviderResponsible(await episodeFor('encounter_id', encounterId, actor.organization_id, tx), actor);
};

/** Finance coordination requires explicit consent from a currently assigned member of each participating episode. */
export const assertEpisodeTeamResponsible = async (episodeId: string, actor: CareEpisodeActor, tx?: Prisma.TransactionClient) => {
  if (CARE_EPISODE_POLICY_MODE === 'legacy') return;
  await assertActorActive(actor, tx);
  const episode = await repo.episodeAuthorityById(episodeId, actor.organization_id, tx);
  if (!episode) throw conflict('errors.care_episode_assignment_required');
  if (episode.status === 'closed') throw conflict('errors.care_episode_closed');
  if (episode.responsible_provider_id !== actor.id && episode.responsible_receptionist_id !== actor.id) {
    throw forbidden('errors.care_episode_not_responsible');
  }
};

/** Financial decisions must come from a person outside the visit's currently assigned team. */
export const assertEpisodeFinanceApproverIndependent = async (
  episode: EpisodeAuthority, actor: CareEpisodeActor, tx: Prisma.TransactionClient, branchId: string,
  requiredGrants: readonly (readonly [string, string])[],
) => {
  if (CARE_EPISODE_POLICY_MODE === 'legacy') return;
  await assertFinancialActorGrants(tx, actor, branchId, requiredGrants);
  if (episode.responsible_provider_id === actor.id || episode.responsible_receptionist_id === actor.id) {
    throw forbidden('errors.care_financial_team_approval_not_allowed');
  }
};

export const assertFinancialActorGrants = async (
  tx: Prisma.TransactionClient, actor: CareEpisodeActor, branchId: string,
  requiredGrants: readonly (readonly [string, string])[],
) => {
  await assertActorActive(actor, tx);
  if (requiredGrants.length) {
    await lockUserPermissionRoles(tx, actor.organization_id, actor.id);
    const current = await financialGrantsInBranch(tx, actor.id, actor.organization_id, branchId, await resolve(actor.organization_id));
    if (requiredGrants.some(([resource, action]) => !current.some((grant) => grant.resource === resource && grant.action === action))) {
      throw forbidden('errors.care_episode_original_grant_required');
    }
  }
};
