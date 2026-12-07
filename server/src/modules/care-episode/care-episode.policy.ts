import { Prisma } from '@prisma/client';
import { CARE_EPISODE_POLICY_MODE } from '../../config/env';
import prisma from '../../config/db';
import { conflict, forbidden } from '../../shared/errors';

export interface CareEpisodeActor {
  id: string;
  organization_id: string;
}

type EpisodeAuthority = {
  status: 'active' | 'assignment_required' | 'closed';
  responsible_provider_id: string;
  responsible_receptionist_id: string | null;
};

const episodeFor = async (
  field: 'appointment_id' | 'encounter_id',
  id: string,
  organizationId: string,
  tx?: Prisma.TransactionClient,
): Promise<EpisodeAuthority | null> => {
  const db = tx ?? prisma;
  const rows = await db.$queryRaw<EpisodeAuthority[]>`
    SELECT status::text AS status, responsible_provider_id, responsible_receptionist_id
    FROM care_episodes
    WHERE organization_id = ${organizationId}::uuid AND ${Prisma.raw(`"${field}"`)} = ${id}::uuid
    LIMIT 1`;
  return rows[0] ?? null;
};

const assertProviderResponsible = async (episode: EpisodeAuthority | null, actor: CareEpisodeActor) => {
  if (CARE_EPISODE_POLICY_MODE === 'legacy') return;
  if (!episode) throw conflict('errors.care_episode_assignment_required');
  if (episode.status === 'closed') throw conflict('errors.care_episode_closed');
  if (episode.responsible_provider_id !== actor.id) throw forbidden('errors.care_episode_not_responsible');
};

export const assertAppointmentProviderResponsible = async (appointmentId: string, actor: CareEpisodeActor, tx?: Prisma.TransactionClient) =>
  assertProviderResponsible(await episodeFor('appointment_id', appointmentId, actor.organization_id, tx), actor);

/** Intake can be recorded by either assigned member of the appointment's active care team. */
export const assertAppointmentTeamResponsible = async (appointmentId: string, actor: CareEpisodeActor, tx?: Prisma.TransactionClient) => {
  if (CARE_EPISODE_POLICY_MODE === 'legacy') return;
  const episode = await episodeFor('appointment_id', appointmentId, actor.organization_id, tx);
  if (!episode) throw conflict('errors.care_episode_assignment_required');
  if (episode.status === 'closed') throw conflict('errors.care_episode_closed');
  if (episode.responsible_provider_id !== actor.id && episode.responsible_receptionist_id !== actor.id) {
    throw forbidden('errors.care_episode_not_responsible');
  }
};

export const assertEncounterProviderResponsible = async (encounterId: string, actor: CareEpisodeActor, tx?: Prisma.TransactionClient) =>
  assertProviderResponsible(await episodeFor('encounter_id', encounterId, actor.organization_id, tx), actor);
