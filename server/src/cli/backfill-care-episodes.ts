/**
 * Resumable historical CareEpisode materialization. Dry-run is the default.
 * Apply only with compatible writers deployed and appointment/encounter assignment writes in maintenance:
 * node dist/cli/backfill-care-episodes.js --apply --maintenance-confirmed [--batch-size 500]
 * Requires DATABASE_BYPASS_URL or DATABASE_MIGRATION_URL. Historical rows are explicitly actorless and source-tagged.
 */
import dotenv from 'dotenv';

dotenv.config();

import { Prisma, PrismaClient } from '@prisma/client';
import { checkConnectionUrl } from './identity-check';

const DEFAULT_BATCH_SIZE = 500;
const numberOption = (name: string, fallback: number) => {
  const index = process.argv.indexOf(name);
  if (index < 0) return fallback;
  const value = Number(process.argv[index + 1]);
  if (!Number.isInteger(value) || value < 1 || value > 5000) throw new Error(`${name} must be an integer from 1 to 5000`);
  return value;
};

export type CareEpisodeBackfillReport = {
  mode: 'dry_run' | 'apply';
  batch_size: number;
  appointments_remaining: number;
  appointments_safe: number;
  appointments_parent_mismatch: number;
  direct_encounters_remaining: number;
  attachable_existing_episodes: number;
  episodes_created: number;
  episodes_attached: number;
};

const counts = async (db: PrismaClient) => {
  const rows = await db.$queryRaw<{
    appointments_remaining: number;
    appointments_safe: number;
    appointments_parent_mismatch: number;
    direct_encounters_remaining: number;
    attachable_existing_episodes: number;
  }[]>`
    WITH appointment_inventory AS (
      SELECT ap.id, ap.provider_id, ap.organization_id, ap.branch_id, ap.patient_id,
        e.id AS encounter_id, e.provider_id AS encounter_provider_id,
        (e.id IS NULL OR (e.organization_id = ap.organization_id AND e.branch_id = ap.branch_id AND e.patient_id = ap.patient_id)) AS parents_match
      FROM appointments ap
      LEFT JOIN care_episodes ce ON ce.appointment_id = ap.id
      LEFT JOIN encounters e ON e.appointment_id = ap.id AND e.status <> 'cancelled'::"EncounterStatus"
      WHERE ce.id IS NULL
    ),
    attachable AS (
      SELECT ce.id
      FROM care_episodes ce
      JOIN appointments ap ON ap.id = ce.appointment_id
      JOIN encounters e ON e.appointment_id = ap.id AND e.status <> 'cancelled'::"EncounterStatus"
      LEFT JOIN encounters prior ON prior.id = ce.encounter_id
      WHERE ce.encounter_id IS NULL OR prior.status = 'cancelled'::"EncounterStatus"
        AND e.organization_id = ce.organization_id AND e.branch_id = ce.branch_id AND e.patient_id = ce.patient_id
        AND e.provider_id = ce.responsible_provider_id AND ap.provider_id = ce.booked_provider_id
    )
    SELECT
      (SELECT count(*)::int FROM appointment_inventory) AS appointments_remaining,
      (SELECT count(*)::int FROM appointment_inventory WHERE parents_match) AS appointments_safe,
      (SELECT count(*)::int FROM appointment_inventory WHERE NOT parents_match) AS appointments_parent_mismatch,
      (SELECT count(*)::int FROM encounters e LEFT JOIN care_episodes ce ON ce.encounter_id = e.id
        WHERE e.appointment_id IS NULL AND ce.id IS NULL) AS direct_encounters_remaining,
      (SELECT count(*)::int FROM attachable) AS attachable_existing_episodes`;
  return rows[0];
};

const createAppointmentBatch = (tx: Prisma.TransactionClient, batchSize: number) => tx.$executeRaw`
  WITH candidates AS (
    SELECT ap.id AS appointment_id, ap.organization_id, ap.branch_id, ap.patient_id,
      ap.provider_id AS booked_provider_id, COALESCE(e.provider_id, ap.provider_id) AS responsible_provider_id,
      COALESCE(e.provider_id, ap.provider_id) AS financial_provider_id, e.id AS encounter_id,
      CASE WHEN ap.status IN ('completed'::"AppointmentStatus", 'cancelled'::"AppointmentStatus", 'no_show'::"AppointmentStatus")
        OR e.status = 'completed'::"EncounterStatus" THEN 'closed'::"CareEpisodeStatus"
        ELSE 'assignment_required'::"CareEpisodeStatus" END AS episode_status
    FROM appointments ap
    LEFT JOIN care_episodes ce ON ce.appointment_id = ap.id
    LEFT JOIN encounters e ON e.appointment_id = ap.id AND e.status <> 'cancelled'::"EncounterStatus"
    WHERE ce.id IS NULL
      AND (e.id IS NULL OR (e.organization_id = ap.organization_id AND e.branch_id = ap.branch_id AND e.patient_id = ap.patient_id))
    ORDER BY ap.id
    LIMIT ${batchSize}
    FOR UPDATE OF ap SKIP LOCKED
  ), inserted AS (
    INSERT INTO care_episodes (
      id, organization_id, branch_id, patient_id, appointment_id, encounter_id,
      responsible_provider_id, booked_provider_id, financial_provider_id, financial_attribution_source,
      status, revision, created_at, updated_at
    )
    SELECT gen_random_uuid(), c.organization_id, c.branch_id, c.patient_id, c.appointment_id, c.encounter_id,
      c.responsible_provider_id, c.booked_provider_id, c.financial_provider_id, 'legacy_observed',
      c.episode_status, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    FROM candidates c
    ON CONFLICT DO NOTHING
    RETURNING id, organization_id, appointment_id, encounter_id, responsible_provider_id, booked_provider_id
  )
  INSERT INTO care_episode_assignment_history (
    id, organization_id, episode_id, mode, actor_id, provider_after_id, responsibility_revision,
    reason_category, reason, evidence_reference, created_at
  )
  SELECT gen_random_uuid(), i.organization_id, i.id, 'historical_backfill'::"CareEpisodeAssignmentMode", NULL,
    i.responsible_provider_id, 1, 'historical_backfill',
    'Reconstructed from current appointment and linked encounter assignments; historical actor and transfer sequence are unavailable.',
    ('backfill:v1:appointment:' || i.appointment_id::text || ':booked_provider:' || i.booked_provider_id::text ||
      ':encounter:' || COALESCE(i.encounter_id::text, 'none') || ':responsible_provider:' || i.responsible_provider_id::text), CURRENT_TIMESTAMP
  FROM inserted i`;

const createDirectEncounterBatch = (tx: Prisma.TransactionClient, batchSize: number) => tx.$executeRaw`
  WITH candidates AS (
    SELECT e.id AS encounter_id, e.organization_id, e.branch_id, e.patient_id, e.provider_id,
      CASE WHEN e.status IN ('completed'::"EncounterStatus", 'cancelled'::"EncounterStatus")
        THEN 'closed'::"CareEpisodeStatus" ELSE 'assignment_required'::"CareEpisodeStatus" END AS episode_status
    FROM encounters e
    LEFT JOIN care_episodes ce ON ce.encounter_id = e.id
    WHERE e.appointment_id IS NULL AND ce.id IS NULL
    ORDER BY e.id
    LIMIT ${batchSize}
    FOR UPDATE OF e SKIP LOCKED
  ), inserted AS (
    INSERT INTO care_episodes (
      id, organization_id, branch_id, patient_id, encounter_id, responsible_provider_id, booked_provider_id,
      financial_provider_id, financial_attribution_source, status, revision, created_at, updated_at
    )
    SELECT gen_random_uuid(), c.organization_id, c.branch_id, c.patient_id, c.encounter_id, c.provider_id, c.provider_id,
      c.provider_id, 'legacy_observed', c.episode_status, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    FROM candidates c
    ON CONFLICT DO NOTHING
    RETURNING id, organization_id, encounter_id, responsible_provider_id
  )
  INSERT INTO care_episode_assignment_history (
    id, organization_id, episode_id, mode, actor_id, provider_after_id, responsibility_revision,
    reason_category, reason, evidence_reference, created_at
  )
  SELECT gen_random_uuid(), i.organization_id, i.id, 'historical_backfill'::"CareEpisodeAssignmentMode", NULL,
    i.responsible_provider_id, 1, 'historical_backfill',
    'Reconstructed from the current encounter provider assignment; historical actor and transfer sequence are unavailable.',
    ('backfill:v1:encounter:' || i.encounter_id::text || ':provider:' || i.responsible_provider_id::text), CURRENT_TIMESTAMP
  FROM inserted i`;

const attachExistingEpisodeBatch = (tx: Prisma.TransactionClient, batchSize: number) => tx.$executeRaw`
  WITH candidates AS (
    SELECT ce.id AS episode_id, e.id AS encounter_id
    FROM care_episodes ce
    JOIN appointments ap ON ap.id = ce.appointment_id
    JOIN encounters e ON e.appointment_id = ap.id AND e.status <> 'cancelled'::"EncounterStatus"
    LEFT JOIN encounters prior ON prior.id = ce.encounter_id
    WHERE (ce.encounter_id IS NULL OR prior.status = 'cancelled'::"EncounterStatus")
      AND e.organization_id = ce.organization_id AND e.branch_id = ce.branch_id AND e.patient_id = ce.patient_id
      AND e.provider_id = ce.responsible_provider_id AND ap.provider_id = ce.booked_provider_id
    ORDER BY ce.id
    LIMIT ${batchSize}
    FOR UPDATE OF ce SKIP LOCKED
  )
  UPDATE care_episodes ce SET encounter_id = c.encounter_id, updated_at = CURRENT_TIMESTAMP
  FROM candidates c WHERE ce.id = c.episode_id AND (ce.encounter_id IS NULL OR ce.encounter_id <> c.encounter_id)`;

export const backfillCareEpisodes = async (db: PrismaClient, batchSize = DEFAULT_BATCH_SIZE, apply = false): Promise<CareEpisodeBackfillReport> => {
  const before = await counts(db);
  let episodesCreated = 0;
  let episodesAttached = 0;
  if (apply) {
    while (true) {
      const result = await db.$transaction(async (tx) => {
        const appointments = await createAppointmentBatch(tx, batchSize);
        const direct = await createDirectEncounterBatch(tx, batchSize);
        const attached = await attachExistingEpisodeBatch(tx, batchSize);
        return { appointments, direct, attached };
      });
      episodesCreated += result.appointments + result.direct;
      episodesAttached += result.attached;
      if (result.appointments + result.direct + result.attached < batchSize) break;
    }
  }
  return {
    mode: apply ? 'apply' : 'dry_run', batch_size: batchSize,
    appointments_remaining: before.appointments_remaining, appointments_safe: before.appointments_safe,
    appointments_parent_mismatch: before.appointments_parent_mismatch,
    direct_encounters_remaining: before.direct_encounters_remaining,
    attachable_existing_episodes: before.attachable_existing_episodes,
    episodes_created: episodesCreated, episodes_attached: episodesAttached,
  };
};

const main = async () => {
  const apply = process.argv.includes('--apply');
  if (apply && !process.argv.includes('--maintenance-confirmed')) {
    throw new Error('Refusing to backfill without --maintenance-confirmed; stop assignment writers or verify every writer materializes CareEpisodes first.');
  }
  const batchSize = numberOption('--batch-size', DEFAULT_BATCH_SIZE);
  const db = new PrismaClient({ datasourceUrl: checkConnectionUrl() });
  try {
    const report = await backfillCareEpisodes(db, batchSize, apply);
    console.log(JSON.stringify(report, null, 2));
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
