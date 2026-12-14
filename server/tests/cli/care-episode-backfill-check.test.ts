import { resetDb, disconnectDb, prisma } from '../setup/db';
import { seedOrgBranchAdmin } from '../setup/auth';
import { careEpisodeBackfillInventory } from '../../src/cli/care-episode-backfill-check';
import { backfillCareEpisodes } from '../../src/cli/backfill-care-episodes';

describe('care episode backfill inventory', () => {
  beforeAll(async () => {
    await resetDb();
    const ctx = await seedOrgBranchAdmin();
    const patient = await prisma.patient.create({
      data: {
        branch_id: ctx.branchId,
        patient_number: 'P-EPISODE-BACKFILL',
        first_name: 'Test',
        last_name: 'Patient',
        phone: '+966500000123',
      },
    });
    const appointment = await prisma.appointment.create({
      data: {
        branch_id: ctx.branchId,
        patient_id: patient.id,
        provider_id: ctx.userId,
        appointment_number: 'APT-EPISODE-BACKFILL',
        date: new Date('2026-12-10T00:00:00.000Z'),
        start_time: '09:00',
        end_time: '09:30',
        duration: 30,
        created_by: ctx.userId,
      },
    });
    await prisma.encounter.create({
      data: {
        branch_id: ctx.branchId,
        patient_id: patient.id,
        provider_id: ctx.userId,
        appointment_id: appointment.id,
        encounter_number: 'ENC-EPISODE-BACKFILL-LINKED',
        encounter_date: new Date('2026-12-10T00:00:00.000Z'),
        created_by: ctx.userId,
      },
    });
    const ambiguousAppointment = await prisma.appointment.create({
      data: {
        branch_id: ctx.branchId,
        patient_id: patient.id,
        provider_id: ctx.userId,
        appointment_number: 'APT-EPISODE-BACKFILL-AMBIGUOUS',
        date: new Date('2026-12-11T00:00:00.000Z'),
        start_time: '10:00',
        end_time: '10:30',
        duration: 30,
        created_by: ctx.userId,
      },
    });
    await prisma.careEpisode.create({
      data: {
        organization_id: ctx.organizationId,
        branch_id: ctx.branchId,
        patient_id: patient.id,
        appointment_id: ambiguousAppointment.id,
        responsible_provider_id: ctx.userId,
        booked_provider_id: ctx.userId,
        status: 'assignment_required',
      },
    });
    await prisma.encounter.create({
      data: {
        branch_id: ctx.branchId,
        patient_id: patient.id,
        provider_id: ctx.userId,
        appointment_id: ambiguousAppointment.id,
        encounter_number: 'ENC-EPISODE-BACKFILL-ATTACHABLE',
        encounter_date: new Date('2026-12-11T00:00:00.000Z'),
        created_by: ctx.userId,
      },
    });
    const mismatchedPatient = await prisma.patient.create({
      data: {
        branch_id: ctx.branchId,
        patient_number: 'P-EPISODE-BACKFILL-MISMATCH',
        first_name: 'Mismatch',
        last_name: 'Patient',
        phone: '+966500000124',
      },
    });
    const mismatchedAppointment = await prisma.appointment.create({
      data: {
        branch_id: ctx.branchId,
        patient_id: patient.id,
        provider_id: ctx.userId,
        appointment_number: 'APT-EPISODE-BACKFILL-MISMATCH',
        date: new Date('2026-12-12T00:00:00.000Z'),
        start_time: '11:00',
        end_time: '11:30',
        duration: 30,
        created_by: ctx.userId,
      },
    });
    await prisma.encounter.create({
      data: {
        branch_id: ctx.branchId,
        patient_id: mismatchedPatient.id,
        provider_id: ctx.userId,
        appointment_id: mismatchedAppointment.id,
        encounter_number: 'ENC-EPISODE-BACKFILL-MISMATCH',
        encounter_date: new Date('2026-12-12T00:00:00.000Z'),
        created_by: ctx.userId,
      },
    });
    await prisma.encounter.create({
      data: {
        branch_id: ctx.branchId,
        patient_id: patient.id,
        provider_id: ctx.userId,
        encounter_number: 'ENC-EPISODE-BACKFILL-DIRECT',
        encounter_date: new Date('2026-12-10T00:00:00.000Z'),
        created_by: ctx.userId,
      },
    });
  });

  afterAll(disconnectDb);

  it('reports missing appointment, linked-visit, and direct-visit episode records without writing', async () => {
    const before = await prisma.careEpisode.count();
    const report = await careEpisodeBackfillInventory(prisma);
    const after = await prisma.careEpisode.count();

    expect(report).toMatchObject({
      appointments_without_episode: 2,
      appointments_safe_to_create: 1,
      appointments_with_multiple_open_encounters: 0,
      appointments_with_parent_mismatch: 1,
      appointments_with_existing_episode_and_multiple_open_encounters: 0,
      direct_encounters_without_episode: 1,
      linked_encounters_attachable_to_existing_episode: 1,
      linked_encounters_missing_appointment_episode: 2,
      linked_encounters_conflicting_with_existing_episode: 0,
    });
    expect(after).toBe(before);
  });

  it('applies a resumable actorless historical backfill from evidenced parent assignments', async () => {
    const before = await prisma.careEpisode.count();
    const dryRun = await backfillCareEpisodes(prisma, 1, false);
    expect(dryRun).toMatchObject({
      mode: 'dry_run', appointments_remaining: 2, appointments_safe: 1,
      appointments_parent_mismatch: 1, direct_encounters_remaining: 1,
      attachable_existing_episodes: 1, episodes_created: 0, episodes_attached: 0,
    });
    expect(await prisma.careEpisode.count()).toBe(before);

    const applied = await backfillCareEpisodes(prisma, 1, true);
    expect(applied).toMatchObject({ mode: 'apply', episodes_created: 2, episodes_attached: 1 });
    expect(await prisma.careEpisode.count()).toBe(before + 2);
    const history = await prisma.careEpisodeAssignmentHistory.findMany({
      where: { mode: 'historical_backfill' },
      select: { actor_id: true, evidence_reference: true, provider_after_id: true },
    });
    expect(history).toHaveLength(2);
    expect(history.every((row) => row.actor_id === null && row.evidence_reference?.startsWith('backfill:v1:'))).toBe(true);

    const retried = await backfillCareEpisodes(prisma, 1, true);
    expect(retried).toMatchObject({
      mode: 'apply', appointments_remaining: 1, appointments_parent_mismatch: 1, direct_encounters_remaining: 0,
      attachable_existing_episodes: 0, episodes_created: 0, episodes_attached: 0,
    });
    expect(await prisma.careEpisode.count()).toBe(before + 2);
  });
});
