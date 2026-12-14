jest.mock('../../src/config/env', () => ({
  ...jest.requireActual('../../src/config/env'),
  CARE_EPISODE_POLICY_MODE: 'strict',
}));

import app from '../../src/app';
import request from 'supertest';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { startAudit } from '../setup/audit';
import {
  createAppointment, FULL_INTAKE, putAppointmentIntake, putEncounterIntake, seedIntakeContext, startVisit,
  type IntakeContext,
} from './fixtures';

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
};

const waitForEpisodeLockWaiter = async () => {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const rows = await prisma.$queryRaw<{ count: bigint }[]>`SELECT COUNT(*) AS count FROM pg_locks WHERE NOT granted`;
    if (Number(rows[0]?.count ?? 0n) >= 1) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('Intake write did not wait on the care episode lock');
};

describe('strict care episode intake responsibility', () => {
  let ctx: IntakeContext;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedIntakeContext(app);
  }, 60_000);
  afterAll(disconnectDb);

  const createAppointmentEpisode = (appointment: { id: string; patient_id: string }) => prisma.careEpisode.create({
    data: {
      organization_id: ctx.organizationId,
      branch_id: ctx.branchId,
      patient_id: appointment.patient_id,
      appointment_id: appointment.id,
      responsible_provider_id: ctx.doctorId,
      responsible_receptionist_id: ctx.receptionistId,
      booked_provider_id: ctx.doctorId,
      financial_provider_id: ctx.doctorId,
      financial_attribution_source: 'appointment_provider',
    },
  });

  it('restricts appointment intake writes to the active assigned team', async () => {
    const appointment = await createAppointment(ctx);
    await createAppointmentEpisode(appointment);
    const unassignedReceptionist = await createUserWithRoles(app, ctx, ['receptionist']);

    const denied = await putAppointmentIntake(app, unassignedReceptionist.token, appointment.id, FULL_INTAKE);
    expect(denied.status).toBe(403);
    expect(await prisma.visitIntake.count({ where: { appointment_id: appointment.id } })).toBe(0);

    const saved = await putAppointmentIntake(app, ctx.receptionistToken, appointment.id, FULL_INTAKE);
    expect(saved.status).toBe(201);
    expect(await prisma.visitIntake.count({ where: { appointment_id: appointment.id } })).toBe(1);
  });

  it('denies a former receptionist intake write queued behind a responsibility handover', async () => {
    const appointment = await createAppointment(ctx);
    const episode = await createAppointmentEpisode(appointment);
    const incoming = await createUserWithRoles(app, ctx, ['receptionist']);

    const locked = deferred();
    const release = deferred();
    const handover = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${episode.id}::uuid FOR UPDATE`;
      locked.resolve();
      await release.promise;
      await tx.careEpisode.update({
        where: { id: episode.id },
        data: { responsible_receptionist_id: incoming.userId, revision: { increment: 1 } },
      });
    });
    await locked.promise;
    const queuedWrite = putAppointmentIntake(app, ctx.receptionistToken, appointment.id, FULL_INTAKE).then((response) => response);
    let completedBeforeLock: Awaited<typeof queuedWrite> | null = null;
    try {
      completedBeforeLock = await Promise.race([
        waitForEpisodeLockWaiter().then(() => null),
        queuedWrite,
      ]);
    } finally {
      release.resolve();
    }
    await handover;

    if (completedBeforeLock) throw new Error(`Intake write returned ${completedBeforeLock.status} before waiting on the episode lock`);
    const denied = await queuedWrite;
    expect(denied.status).toBe(403);
    expect(await prisma.visitIntake.count({ where: { appointment_id: appointment.id } })).toBe(0);
    expect((await prisma.careEpisode.findUniqueOrThrow({ where: { id: episode.id } })).responsible_receptionist_id).toBe(incoming.userId);
  }, 60_000);

  it('denies a former receptionist call queued behind a responsibility handover', async () => {
    const appointment = await createAppointment(ctx);
    const episode = await createAppointmentEpisode(appointment);
    const incoming = await createUserWithRoles(app, ctx, ['receptionist']);

    const locked = deferred();
    const release = deferred();
    const handover = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${episode.id}::uuid FOR UPDATE`;
      locked.resolve();
      await release.promise;
      await tx.careEpisode.update({
        where: { id: episode.id },
        data: { responsible_receptionist_id: incoming.userId, revision: { increment: 1 } },
      });
    });
    await locked.promise;
    const queuedCall = request(app).post(`/api/v1/appointments/${appointment.id}/call`).set(bearer(ctx.receptionistToken)).then((response) => response);
    let completedBeforeLock: Awaited<typeof queuedCall> | null = null;
    try {
      completedBeforeLock = await Promise.race([
        waitForEpisodeLockWaiter().then(() => null),
        queuedCall,
      ]);
    } finally {
      release.resolve();
    }
    await handover;

    if (completedBeforeLock) throw new Error(`Call action returned ${completedBeforeLock.status} before waiting on the episode lock`);
    const denied = await queuedCall;
    expect(denied.status).toBe(403);
    const persisted = await prisma.appointment.findUniqueOrThrow({ where: { id: appointment.id } });
    expect(persisted.call_count).toBe(0);
    expect(persisted.called_by).toBeNull();
    expect((await prisma.careEpisode.findUniqueOrThrow({ where: { id: episode.id } })).responsible_receptionist_id).toBe(incoming.userId);
  }, 60_000);

  it('restricts encounter intake writes to the responsible provider', async () => {
    const appointment = await createAppointment(ctx, { patientId: ctx.otherPatientId });
    await createAppointmentEpisode(appointment);
    const visit = await startVisit(app, ctx, { appointment_id: appointment.id });

    for (const action of ['read', 'record_intake']) {
      const permission = await prisma.permission.findFirstOrThrow({ where: { resource: 'encounters', action } });
      await prisma.rolePermission.upsert({
        where: { role_id_permission_id: { role_id: ctx.roles.doctor, permission_id: permission.id } },
        update: { scope: 'all' },
        create: { organization_id: ctx.organizationId, role_id: ctx.roles.doctor, permission_id: permission.id, scope: 'all' },
      });
    }

    const denied = await putEncounterIntake(app, ctx.otherDoctorToken, visit.id, FULL_INTAKE);
    expect(denied.status).toBe(403);
    expect(await prisma.visitIntake.count({ where: { encounter_id: visit.id } })).toBe(0);

    const saved = await putEncounterIntake(app, ctx.doctorToken, visit.id, FULL_INTAKE);
    expect(saved.status).toBe(201);
    expect(await prisma.visitIntake.count({ where: { encounter_id: visit.id } })).toBe(1);
  });

  it('denies a former provider intake write queued behind emergency takeover', async () => {
    const appointment = await createAppointment(ctx, { patientId: ctx.otherPatientId });
    const episode = await createAppointmentEpisode(appointment);
    const visit = await startVisit(app, ctx, { appointment_id: appointment.id });

    for (const action of ['read', 'record_intake']) {
      const permission = await prisma.permission.findFirstOrThrow({ where: { resource: 'encounters', action } });
      await prisma.rolePermission.upsert({
        where: { role_id_permission_id: { role_id: ctx.roles.doctor, permission_id: permission.id } },
        update: { scope: 'all' },
        create: { organization_id: ctx.organizationId, role_id: ctx.roles.doctor, permission_id: permission.id, scope: 'all' },
      });
    }

    const locked = deferred();
    const release = deferred();
    const takeover = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${episode.id}::uuid FOR UPDATE`;
      locked.resolve();
      await release.promise;
      await tx.careEpisode.update({
        where: { id: episode.id },
        data: { responsible_provider_id: ctx.otherDoctorId, revision: { increment: 1 } },
      });
      await tx.encounter.update({ where: { id: visit.id }, data: { provider_id: ctx.otherDoctorId } });
    });
    await locked.promise;
    const queuedWrite = putEncounterIntake(app, ctx.doctorToken, visit.id, FULL_INTAKE).then((response) => response);
    let completedBeforeLock: Awaited<typeof queuedWrite> | null = null;
    try {
      completedBeforeLock = await Promise.race([
        waitForEpisodeLockWaiter().then(() => null),
        queuedWrite,
      ]);
    } finally {
      release.resolve();
    }
    await takeover;

    if (completedBeforeLock) throw new Error(`Encounter intake write returned ${completedBeforeLock.status} before waiting on the episode lock`);
    const denied = await queuedWrite;
    expect(denied.status).toBe(403);
    expect(await prisma.visitIntake.count({ where: { encounter_id: visit.id } })).toBe(0);
    expect((await prisma.careEpisode.findUniqueOrThrow({ where: { id: episode.id } })).responsible_provider_id).toBe(ctx.otherDoctorId);
  }, 60_000);
});
