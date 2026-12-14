/**
 * Read-only inventory for historical CareEpisode materialization. This command never writes records.
 * Use the bypass/owner connection: node dist/cli/care-episode-backfill-check.js [--json].
 */
import dotenv from 'dotenv';

dotenv.config();

import { PrismaClient } from '@prisma/client';
import { checkConnectionUrl } from './identity-check';

export type CareEpisodeBackfillInventory = {
  appointments_without_episode: number;
  appointments_safe_to_create: number;
  appointments_with_multiple_open_encounters: number;
  appointments_with_parent_mismatch: number;
  appointments_with_existing_episode_and_multiple_open_encounters: number;
  direct_encounters_without_episode: number;
  linked_encounters_attachable_to_existing_episode: number;
  linked_encounters_missing_appointment_episode: number;
  linked_encounters_conflicting_with_existing_episode: number;
};

/** Counts only, with no patient/clinical data and no mutations. */
export const careEpisodeBackfillInventory = async (db: PrismaClient): Promise<CareEpisodeBackfillInventory> => {
  const appointments = await db.$queryRaw<{
    appointments_without_episode: number;
    appointments_safe_to_create: number;
    appointments_with_multiple_open_encounters: number;
    appointments_with_parent_mismatch: number;
  }[]>`
    WITH open_encounters AS (
      SELECT appointment_id, count(*)::int AS encounter_count,
        bool_or(e.organization_id IS DISTINCT FROM a.organization_id
          OR e.branch_id IS DISTINCT FROM a.branch_id
          OR e.patient_id IS DISTINCT FROM a.patient_id) AS parent_mismatch
      FROM encounters e
      JOIN appointments a ON a.id = e.appointment_id
      WHERE e.appointment_id IS NOT NULL AND e.status <> 'cancelled'::"EncounterStatus"
      GROUP BY appointment_id
    ), missing AS (
      SELECT a.id, coalesce(oe.encounter_count, 0) AS encounter_count, coalesce(oe.parent_mismatch, false) AS parent_mismatch
      FROM appointments a
      LEFT JOIN care_episodes ce ON ce.appointment_id = a.id
      LEFT JOIN open_encounters oe ON oe.appointment_id = a.id
      WHERE ce.id IS NULL
    )
    SELECT count(*)::int AS appointments_without_episode,
      count(*) FILTER (WHERE encounter_count <= 1 AND NOT parent_mismatch)::int AS appointments_safe_to_create,
      count(*) FILTER (WHERE encounter_count > 1)::int AS appointments_with_multiple_open_encounters,
      count(*) FILTER (WHERE parent_mismatch)::int AS appointments_with_parent_mismatch
    FROM missing`;

  const encounters = await db.$queryRaw<{
    appointments_with_existing_episode_and_multiple_open_encounters: number;
    direct_encounters_without_episode: number;
    linked_encounters_attachable_to_existing_episode: number;
    linked_encounters_missing_appointment_episode: number;
    linked_encounters_conflicting_with_existing_episode: number;
  }[]>`
    WITH existing_episode_open_counts AS (
      SELECT ce.appointment_id, count(e.id)::int AS open_encounter_count
      FROM care_episodes ce
      JOIN encounters e ON e.appointment_id = ce.appointment_id AND e.status <> 'cancelled'::"EncounterStatus"
      WHERE ce.appointment_id IS NOT NULL
      GROUP BY ce.appointment_id
    )
    SELECT
      (SELECT count(*)::int FROM existing_episode_open_counts WHERE open_encounter_count > 1)
        AS appointments_with_existing_episode_and_multiple_open_encounters,
      count(*) FILTER (WHERE e.appointment_id IS NULL AND ce.id IS NULL)::int AS direct_encounters_without_episode,
      count(*) FILTER (WHERE e.appointment_id IS NOT NULL AND ce.id IS NOT NULL AND ce.encounter_id IS NULL
        AND e.status <> 'cancelled'::"EncounterStatus"
        AND (SELECT count(*) FROM encounters open_visit WHERE open_visit.appointment_id = e.appointment_id
          AND open_visit.status <> 'cancelled'::"EncounterStatus") = 1
        AND e.organization_id IS NOT DISTINCT FROM ce.organization_id
        AND e.branch_id IS NOT DISTINCT FROM ce.branch_id
        AND e.patient_id IS NOT DISTINCT FROM ce.patient_id)::int AS linked_encounters_attachable_to_existing_episode,
      count(*) FILTER (WHERE e.appointment_id IS NOT NULL AND ce.id IS NULL)::int AS linked_encounters_missing_appointment_episode,
      count(*) FILTER (WHERE e.appointment_id IS NOT NULL AND ce.id IS NOT NULL AND ce.encounter_id IS NOT NULL
        AND ce.encounter_id IS DISTINCT FROM e.id AND e.status <> 'cancelled'::"EncounterStatus")::int AS linked_encounters_conflicting_with_existing_episode
    FROM encounters e
    LEFT JOIN care_episodes ce ON ce.encounter_id = e.id
      OR (e.appointment_id IS NOT NULL AND ce.appointment_id = e.appointment_id)`;

  return { ...appointments[0], ...encounters[0] };
};

const main = async () => {
  const db = new PrismaClient({ datasourceUrl: checkConnectionUrl() });
  try {
    const inventory = await careEpisodeBackfillInventory(db);
    if (process.argv.includes('--json')) {
      console.log(JSON.stringify({ generated_at: new Date().toISOString(), read_only: true, inventory }, null, 2));
      return;
    }
    console.log('Care episode backfill inventory (read-only)');
    for (const [name, count] of Object.entries(inventory)) console.log(`${name}: ${count}`);
  } finally {
    await db.$disconnect();
  }
};

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
