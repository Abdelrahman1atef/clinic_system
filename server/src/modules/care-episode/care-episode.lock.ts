import { Prisma } from '@prisma/client';
import { conflict } from '../../shared/errors';

/**
 * CareEpisode is the serialization root for all responsibility changes and
 * episode-scoped writes. Acquire it before encounter, invoice, request, or
 * outbox rows. Multi-episode operations must call this in sorted UUID order.
 */
export const lockCareEpisode = async (tx: Prisma.TransactionClient, episodeId: string): Promise<boolean> => {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM care_episodes WHERE id = ${episodeId}::uuid FOR UPDATE`;
  return rows.length === 1;
};

export const lockCareEpisodes = async (tx: Prisma.TransactionClient, episodeIds: readonly string[]): Promise<void> => {
  for (const id of [...new Set(episodeIds)].sort()) {
    if (!(await lockCareEpisode(tx, id))) throw conflict('errors.stale_update');
  }
};

/** Resolve and lock every linked encounter episode in stable episode-ID order for document re-link operations. */
export const lockCareEpisodesForEncounters = async (tx: Prisma.TransactionClient, organizationId: string, encounterIds: readonly string[]) => {
  const ids = [...new Set(encounterIds)].sort();
  if (ids.length === 0) return;
  const episodes = await tx.careEpisode.findMany({
    where: { organization_id: organizationId, encounter_id: { in: ids } },
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  await lockCareEpisodes(tx, episodes.map((episode) => episode.id));
};

export const lockCareEpisodeByParent = async (
  tx: Prisma.TransactionClient,
  parent: { type: 'appointment' | 'encounter'; id: string },
  organizationId: string,
): Promise<string | null> => {
  const column = parent.type === 'appointment' ? 'appointment_id' : 'encounter_id';
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM care_episodes
    WHERE organization_id = ${organizationId}::uuid AND ${Prisma.raw(`"${column}"`)} = ${parent.id}::uuid`;
  if (!rows[0]) return null;
  return (await lockCareEpisode(tx, rows[0].id)) ? rows[0].id : null;
};

/** Internal encounter writes already have an organization-validated encounter ID. */
export const lockCareEpisodeForEncounter = async (tx: Prisma.TransactionClient, encounterId: string): Promise<string | null> => {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM care_episodes WHERE encounter_id = ${encounterId}::uuid`;
  if (!rows[0]) return null;
  return (await lockCareEpisode(tx, rows[0].id)) ? rows[0].id : null;
};
