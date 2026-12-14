jest.mock('../../src/config/env', () => ({
  ...jest.requireActual('../../src/config/env'),
  CARE_EPISODE_POLICY_MODE: 'strict',
}));

import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles, loginAs, seedOrgBranchAdmin } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { nextDate, seedBranchCalendar, seedProvider } from '../setup/scheduling';
import type { SeededContext } from '../setup/auth';
import { admitAfterPayment } from '../../src/modules/appointment/appointment.service';
import { runAsOrganization } from '../../src/shared/request-context';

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
  throw new Error('Reschedule did not wait on the old episode lock');
};

describe('care episode strict appointment reschedule policy', () => {
  let ctx: SeededContext;
  let ownerToken: string;
  let doctor: { id: string; token: string };
  let incoming: { id: string; token: string };
  let receptionist: { userId: string; token: string };
  let patientId: string;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    ownerToken = await loginAs(app);
    const calendar = await seedBranchCalendar(ctx);
    patientId = calendar.patient.id;
    doctor = await seedProvider(app, ctx);
    incoming = await seedProvider(app, ctx);
    receptionist = await createUserWithRoles(app, ctx, ['receptionist']);
  }, 60_000);
  afterAll(disconnectDb);

  it('rechecks the old responsibility under lock before cancelling and creating a replacement', async () => {
    const date = nextDate(0, 3);
    const booked = await request(app).post('/api/v1/appointments').set(bearer(ownerToken)).send({
      patient_id: patientId, provider_id: doctor.id, date, start_time: '10:00', duration: 30, type: 'follow_up',
    });
    expect(booked.status).toBe(201);
    const appointmentId = booked.body.data.id as string;
    const episode = await prisma.careEpisode.findFirstOrThrow({ where: { appointment_id: appointmentId } });
    await prisma.careEpisode.update({ where: { id: episode.id }, data: { responsible_receptionist_id: receptionist.userId } });

    const locked = deferred();
    const release = deferred();
    const transaction = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${episode.id}::uuid FOR UPDATE`;
      locked.resolve();
      await release.promise;
      await tx.careEpisode.update({ where: { id: episode.id }, data: { responsible_provider_id: incoming.id, revision: { increment: 1 } } });
      await tx.appointment.update({ where: { id: appointmentId }, data: { provider_id: incoming.id } });
    });
    await locked.promise;
    const rescheduling = request(app).post(`/api/v1/appointments/${appointmentId}/reschedule`).set(bearer(doctor.token))
      .send({ date: nextDate(1, 3), start_time: '10:30' }).then((response) => response);
    let completedBeforeLock: request.Response | null = null;
    try {
      completedBeforeLock = await Promise.race([
        waitForEpisodeLockWaiter().then(() => null),
        rescheduling,
      ]);
    } finally {
      release.resolve();
    }
    await transaction;

    if (completedBeforeLock) throw new Error(`Reschedule returned ${completedBeforeLock.status} before waiting on the episode lock`);
    const refused = await rescheduling;
    expect(refused.status).toBe(403);
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: appointmentId } })).status).toBe('scheduled');
    expect((await prisma.careEpisode.findUniqueOrThrow({ where: { id: episode.id } })).responsible_provider_id).toBe(incoming.id);
    expect(await prisma.appointment.count({ where: { rescheduled_from: appointmentId } })).toBe(0);
  }, 60_000);

  it('denies a former provider no-show action queued behind a takeover', async () => {
    const date = nextDate(0, 4);
    const booked = await request(app).post('/api/v1/appointments').set(bearer(ownerToken)).send({
      patient_id: patientId, provider_id: doctor.id, date, start_time: '11:00', duration: 30, type: 'follow_up',
    });
    expect(booked.status).toBe(201);
    const appointmentId = booked.body.data.id as string;
    const episode = await prisma.careEpisode.findFirstOrThrow({ where: { appointment_id: appointmentId } });

    const locked = deferred();
    const release = deferred();
    const transaction = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${episode.id}::uuid FOR UPDATE`;
      locked.resolve();
      await release.promise;
      await tx.careEpisode.update({ where: { id: episode.id }, data: { responsible_provider_id: incoming.id, revision: { increment: 1 } } });
      await tx.appointment.update({ where: { id: appointmentId }, data: { provider_id: incoming.id } });
    });
    await locked.promise;
    const noShow = request(app).post(`/api/v1/appointments/${appointmentId}/no-show`).set(bearer(doctor.token))
      .send({ early: true }).then((response) => response);
    let completedBeforeLock: request.Response | null = null;
    try {
      completedBeforeLock = await Promise.race([
        waitForEpisodeLockWaiter().then(() => null),
        noShow,
      ]);
    } finally {
      release.resolve();
    }
    await transaction;

    if (completedBeforeLock) throw new Error(`No-show returned ${completedBeforeLock.status} before waiting on the episode lock`);
    const refused = await noShow;
    expect(refused.status).toBe(403);
    const persisted = await prisma.appointment.findUniqueOrThrow({ where: { id: appointmentId } });
    expect(persisted.status).toBe('scheduled');
    expect(persisted.no_show_marked_by).toBeNull();
    expect((await prisma.careEpisode.findUniqueOrThrow({ where: { id: episode.id } })).responsible_provider_id).toBe(incoming.id);
  }, 60_000);

  it('denies a former provider undo-no-show action queued behind a takeover without restoring the appointment', async () => {
    const date = nextDate(0, 4);
    const booked = await request(app).post('/api/v1/appointments').set(bearer(ownerToken)).send({
      patient_id: patientId, provider_id: doctor.id, date, start_time: '11:15', duration: 30, type: 'follow_up',
    });
    expect(booked.status).toBe(201);
    const appointmentId = booked.body.data.id as string;
    const episode = await prisma.careEpisode.findFirstOrThrow({ where: { appointment_id: appointmentId } });
    const beforeNoShowCount = (await prisma.patient.findUniqueOrThrow({ where: { id: patientId } })).no_show_count;
    await prisma.appointment.update({ where: { id: appointmentId }, data: { status: 'no_show', no_show_marked_by: receptionist.userId } });

    const locked = deferred();
    const release = deferred();
    const transaction = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${episode.id}::uuid FOR UPDATE`;
      locked.resolve();
      await release.promise;
      await tx.careEpisode.update({ where: { id: episode.id }, data: { responsible_provider_id: incoming.id, revision: { increment: 1 } } });
      await tx.appointment.update({ where: { id: appointmentId }, data: { provider_id: incoming.id } });
    });
    await locked.promise;
    const undoNoShow = request(app).post(`/api/v1/appointments/${appointmentId}/undo-no-show`).set(bearer(doctor.token))
      .send({}).then((response) => response);
    let completedBeforeLock: request.Response | null = null;
    try {
      completedBeforeLock = await Promise.race([
        waitForEpisodeLockWaiter().then(() => null),
        undoNoShow,
      ]);
    } finally {
      release.resolve();
    }
    await transaction;

    if (completedBeforeLock) throw new Error(`Undo-no-show returned ${completedBeforeLock.status} before waiting on the episode lock`);
    const refused = await undoNoShow;
    expect(refused.status).toBe(403);
    expect(await prisma.appointment.findUniqueOrThrow({ where: { id: appointmentId } })).toMatchObject({
      status: 'no_show', no_show_marked_by: receptionist.userId,
    });
    expect((await prisma.patient.findUniqueOrThrow({ where: { id: patientId } })).no_show_count).toBe(beforeNoShowCount);
    expect((await prisma.careEpisode.findUniqueOrThrow({ where: { id: episode.id } })).responsible_provider_id).toBe(incoming.id);
  }, 60_000);

  it('denies a former provider cancellation queued behind a takeover without closing the appointment', async () => {
    const deletePermission = await prisma.permission.findFirstOrThrow({ where: { resource: 'appointments', action: 'delete' } });
    await prisma.rolePermission.upsert({
      where: { role_id_permission_id: { role_id: ctx.roles.doctor, permission_id: deletePermission.id } },
      update: { scope: 'all' },
      create: { organization_id: ctx.organizationId, role_id: ctx.roles.doctor, permission_id: deletePermission.id, scope: 'all' },
    });
    const date = nextDate(0, 5);
    const booked = await request(app).post('/api/v1/appointments').set(bearer(ownerToken)).send({
      patient_id: patientId, provider_id: doctor.id, date, start_time: '11:30', duration: 30, type: 'follow_up',
    });
    expect(booked.status).toBe(201);
    const appointmentId = booked.body.data.id as string;
    const episode = await prisma.careEpisode.findFirstOrThrow({ where: { appointment_id: appointmentId } });

    const locked = deferred();
    const release = deferred();
    const transaction = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${episode.id}::uuid FOR UPDATE`;
      locked.resolve();
      await release.promise;
      await tx.careEpisode.update({ where: { id: episode.id }, data: { responsible_provider_id: incoming.id, revision: { increment: 1 } } });
      await tx.appointment.update({ where: { id: appointmentId }, data: { provider_id: incoming.id } });
    });
    await locked.promise;
    const cancellation = request(app).delete(`/api/v1/appointments/${appointmentId}`).set(bearer(doctor.token))
      .send({ cancellation_reason: 'Queued during responsibility transfer' }).then((response) => response);
    let completedBeforeLock: request.Response | null = null;
    try {
      completedBeforeLock = await Promise.race([
        waitForEpisodeLockWaiter().then(() => null),
        cancellation,
      ]);
    } finally {
      release.resolve();
    }
    await transaction;

    if (completedBeforeLock) throw new Error(`Cancellation returned ${completedBeforeLock.status} before waiting on the episode lock`);
    const refused = await cancellation;
    expect(refused.status).toBe(403);
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: appointmentId } })).status).toBe('scheduled');
    expect((await prisma.careEpisode.findUniqueOrThrow({ where: { id: episode.id } })).responsible_provider_id).toBe(incoming.id);
  }, 60_000);

  it('serializes the bounded payment admission effect with takeover without restoring old provider responsibility', async () => {
    const date = nextDate(1, 5);
    const booked = await request(app).post('/api/v1/appointments').set(bearer(ownerToken)).send({
      patient_id: patientId, provider_id: doctor.id, date, start_time: '11:00', duration: 30, type: 'follow_up',
    });
    expect(booked.status).toBe(201);
    const appointmentId = booked.body.data.id as string;
    await prisma.appointment.update({ where: { id: appointmentId }, data: { status: 'awaiting_payment' } });
    const episode = await prisma.careEpisode.findFirstOrThrow({ where: { appointment_id: appointmentId } });

    const locked = deferred();
    const release = deferred();
    const transaction = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM care_episodes WHERE id = ${episode.id}::uuid FOR UPDATE`;
      locked.resolve();
      await release.promise;
      await tx.careEpisode.update({ where: { id: episode.id }, data: { responsible_provider_id: incoming.id, revision: { increment: 1 } } });
      await tx.appointment.update({ where: { id: appointmentId }, data: { provider_id: incoming.id } });
    });
    await locked.promise;
    const admission = runAsOrganization(ctx.organizationId, () => admitAfterPayment(appointmentId, 'INV-TEST', {
      id: ctx.userId, organization_id: ctx.organizationId, branch_id: ctx.branchId,
    })).then((response) => response);
    let completedBeforeLock: Awaited<typeof admission> | null = null;
    try {
      completedBeforeLock = await Promise.race([
        waitForEpisodeLockWaiter().then(() => null),
        admission,
      ]);
    } finally {
      release.resolve();
    }
    await transaction;

    if (completedBeforeLock) throw new Error('Payment admission completed before waiting on the episode lock');
    expect(await admission).not.toBeNull();
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: appointmentId } })).status).toBe('checked_in');
    expect((await prisma.careEpisode.findUniqueOrThrow({ where: { id: episode.id } })).responsible_provider_id).toBe(incoming.id);
  }, 60_000);

  it('denies non-team users on check-in, unpaid admission, cancellation, no-show and undo-no-show routes', async () => {
    const date = nextDate(2, 7);
    const booked = await request(app).post('/api/v1/appointments').set(bearer(ownerToken)).send({
      patient_id: patientId, provider_id: doctor.id, date, start_time: '09:30', duration: 30, type: 'follow_up',
    });
    expect(booked.status).toBe(201);
    const appointmentId = booked.body.data.id as string;
    const episode = await prisma.careEpisode.findFirstOrThrow({ where: { appointment_id: appointmentId } });
    await prisma.careEpisode.update({ where: { id: episode.id }, data: { responsible_receptionist_id: receptionist.userId, status: 'active' } });

    const checkIn = await request(app).post(`/api/v1/appointments/${appointmentId}/check-in`).set(bearer(ownerToken)).send({});
    expect(checkIn.status).toBe(403);
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: appointmentId } })).status).toBe('scheduled');

    await prisma.appointment.update({ where: { id: appointmentId }, data: { status: 'awaiting_payment' } });
    const unpaidAdmission = await request(app).post(`/api/v1/appointments/${appointmentId}/admit-unpaid`).set(bearer(ownerToken))
      .send({ reason: 'Non-team override attempt' });
    expect(unpaidAdmission.status).toBe(403);
    expect(await prisma.appointment.findUniqueOrThrow({ where: { id: appointmentId } })).toMatchObject({
      status: 'awaiting_payment', unpaid_admission_reason: null,
    });

    await prisma.appointment.update({ where: { id: appointmentId }, data: { status: 'scheduled' } });
    const cancelled = await request(app).delete(`/api/v1/appointments/${appointmentId}`).set(bearer(ownerToken))
      .send({ cancellation_reason: 'Non-team cancellation attempt' });
    expect(cancelled.status).toBe(403);
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: appointmentId } })).status).toBe('scheduled');

    const noShow = await request(app).post(`/api/v1/appointments/${appointmentId}/no-show`).set(bearer(ownerToken)).send({ early: true });
    expect(noShow.status).toBe(403);
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: appointmentId } })).no_show_marked_by).toBeNull();

    await prisma.appointment.update({ where: { id: appointmentId }, data: { status: 'no_show' } });
    const undoNoShow = await request(app).post(`/api/v1/appointments/${appointmentId}/undo-no-show`).set(bearer(ownerToken)).send({});
    expect(undoNoShow.status).toBe(403);
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: appointmentId } })).status).toBe('no_show');
  }, 60_000);
});
