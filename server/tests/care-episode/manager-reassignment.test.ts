jest.mock('../../src/config/env', () => ({
  ...jest.requireActual('../../src/config/env'),
  CARE_EPISODE_POLICY_MODE: 'strict',
}));

import request from 'supertest';
import app from '../../src/app';
import { bearer, createUserWithRoles } from '../setup/auth';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { startAudit, waitForAudit } from '../setup/audit';
import { createAppointment, seedCycleContext, type CycleContext } from '../cycle/fixtures';

/**
 * 2026-12-23 (owner ruling): a manager hands a waiting visit from one provider to another, immediately, including to
 * himself when he is himself a service provider. The patient is checked in and the responsible doctor has gone home, so
 * neither the doctor-to-doctor offer (it needs the outgoing doctor) nor the emergency takeover (it needs an in-progress
 * visit) reaches them.
 */
const reason = 'The responsible doctor left for the day and the patient is waiting';
const key = (suffix: string) => `manager-reassign-${suffix}-0001`;

/** A checked-in appointment with an episode whose doctor is responsible, plus the desk that keeps the episode active. */
const waitingVisit = async (ctx: CycleContext, providerId: string) => {
  const appointment = await createAppointment(ctx, { status: 'checked_in', providerId });
  const episode = await prisma.careEpisode.create({
    data: {
      organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: ctx.patientId,
      appointment_id: appointment.id, responsible_provider_id: providerId, booked_provider_id: providerId,
      responsible_receptionist_id: ctx.receptionist.id, status: 'active',
    },
  });
  return { appointment, episode };
};

const reassign = (episodeId: string, token: string, body: Record<string, unknown>) =>
  request(app).post(`/api/v1/care-episodes/${episodeId}/provider-reassignments`).set(bearer(token)).send(body);

describe('manager provider reassignment', () => {
  let ctx: CycleContext;
  let managerId: string;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    managerId = ctx.userId; // the seeded Owner, who is also a service provider in the branch
  }, 60_000);
  afterAll(disconnectDb);

  it('moves a checked-in waiting visit to another provider at once, without an offer to accept', async () => {
    const { appointment, episode } = await waitingVisit(ctx, ctx.doctor.id);
    const res = await reassign(episode.id, ctx.ownerToken, {
      expected_revision: episode.revision, target_user_id: ctx.otherDoctor.id, idempotency_key: key('move'),
      reason_category: 'coverage', reason,
    });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ episode_id: episode.id, responsible_provider_id: ctx.otherDoctor.id, revision: episode.revision + 1 });

    expect(await prisma.careEpisode.findUniqueOrThrow({ where: { id: episode.id } })).toMatchObject({
      responsible_provider_id: ctx.otherDoctor.id, revision: episode.revision + 1, status: 'active',
    });
    // The appointment moves with the episode, or the new provider cannot open the visit.
    expect(await prisma.appointment.findUniqueOrThrow({ where: { id: appointment.id } })).toMatchObject({ provider_id: ctx.otherDoctor.id });
    expect(await prisma.careEpisodeAssignmentHistory.findMany({ where: { episode_id: episode.id } })).toMatchObject([{
      mode: 'manager_reassignment', actor_id: managerId, provider_before_id: ctx.doctor.id, provider_after_id: ctx.otherDoctor.id,
      responsibility_revision: episode.revision + 1, reason_category: 'coverage', reason,
    }]);
    // Immediate: nothing is left waiting for an acceptance.
    expect(await prisma.careEpisodeTransferOffer.count({ where: { episode_id: episode.id } })).toBe(0);
    // The doctor being replaced hears about it as well as the new one.
    const notices = await prisma.notification.findMany({
      where: { event_key: `care-episode:${episode.id}:responsibility:${episode.revision + 1}` }, select: { user_id: true, title_key: true },
    });
    expect(notices.map((n) => n.user_id)).toEqual(expect.arrayContaining([ctx.doctor.id, ctx.otherDoctor.id]));
    expect(notices.every((n) => n.title_key === 'notification.care_episode_reassigned.title')).toBe(true);
    // The write is audited against the episode by the audit middleware, with the change it made.
    const entry = await waitForAudit({ entity_type: 'care_episode', entity_id: episode.id, action: 'update' });
    expect(entry.changes).toMatchObject({ responsible_provider_id: { before: ctx.doctor.id, after: ctx.otherDoctor.id } });
  }, 60_000);

  it('lets a manager who is himself a provider make himself the responsible doctor', async () => {
    const { appointment, episode } = await waitingVisit(ctx, ctx.doctor.id);
    const res = await reassign(episode.id, ctx.ownerToken, {
      expected_revision: episode.revision, target_user_id: managerId, idempotency_key: key('self'),
      reason_category: 'coverage', reason,
    });
    expect(res.status).toBe(200);
    expect(await prisma.careEpisode.findUniqueOrThrow({ where: { id: episode.id } })).toMatchObject({ responsible_provider_id: managerId });
    expect(await prisma.appointment.findUniqueOrThrow({ where: { id: appointment.id } })).toMatchObject({ provider_id: managerId });
  }, 60_000);

  it('refuses a manager who is not a service provider the right to assign himself', async () => {
    const admin = await createUserWithRoles(app, ctx, ['admin']);
    expect(await prisma.user.findUniqueOrThrow({ where: { id: admin.userId } })).toMatchObject({ is_provider: false });
    const { episode } = await waitingVisit(ctx, ctx.doctor.id);
    const res = await reassign(episode.id, admin.token, {
      expected_revision: episode.revision, target_user_id: admin.userId, idempotency_key: key('nonprovider'),
      reason_category: 'coverage', reason,
    });
    expect(res.status).toBe(404);
    expect(await prisma.careEpisode.findUniqueOrThrow({ where: { id: episode.id } })).toMatchObject({ responsible_provider_id: ctx.doctor.id });
  }, 60_000);

  it('refuses a doctor the manager capability, and leaves the doctor-to-doctor offer as it was', async () => {
    const { appointment, episode } = await waitingVisit(ctx, ctx.doctor.id);
    const asDoctor = await reassign(episode.id, ctx.doctor.token, {
      expected_revision: episode.revision, target_user_id: ctx.otherDoctor.id, idempotency_key: key('doctor'),
      reason_category: 'coverage', reason,
    });
    expect(asDoctor.status).toBe(403);
    // The manager does not inherit the doctor's own transfer grant either: that path stays the doctor's.
    const asManager = await request(app).post(`/api/v1/care-episodes/appointments/${appointment.id}/provider-transfers`)
      .set(bearer(ctx.ownerToken)).send({
        expected_revision: episode.revision, target_user_id: ctx.otherDoctor.id, idempotency_key: key('offer'),
        reason_category: 'coverage', reason,
      });
    expect(asManager.status).toBe(403);
    const asResponsibleDoctor = await request(app).post(`/api/v1/care-episodes/appointments/${appointment.id}/provider-transfers`)
      .set(bearer(ctx.doctor.token)).send({
        expected_revision: episode.revision, target_user_id: ctx.otherDoctor.id, idempotency_key: key('offer-doctor'),
        reason_category: 'coverage', reason,
      });
    expect(asResponsibleDoctor.status).toBe(200);
    expect(asResponsibleDoctor.body.data.status).toBe('pending');
  }, 60_000);

  it('answers a repeated request with what the first one recorded, and refuses a changed one under the same key', async () => {
    const { episode } = await waitingVisit(ctx, ctx.doctor.id);
    const body = {
      expected_revision: episode.revision, target_user_id: ctx.otherDoctor.id, idempotency_key: key('replay'),
      reason_category: 'coverage', reason,
    };
    const first = await reassign(episode.id, ctx.ownerToken, body);
    const replay = await reassign(episode.id, ctx.ownerToken, body);
    expect(replay.status).toBe(200);
    expect(replay.body.data).toEqual(first.body.data);
    expect(await prisma.careEpisodeAssignmentHistory.count({ where: { episode_id: episode.id } })).toBe(1);
    expect((await reassign(episode.id, ctx.ownerToken, { ...body, target_user_id: managerId })).status).toBe(409);
    expect((await reassign(episode.id, ctx.ownerToken, { ...body, idempotency_key: key('stale') })).status).toBe(409);
  }, 60_000);

  it('refuses a visit that cannot be worked and the doctor it is already assigned to', async () => {
    const completed = await createAppointment(ctx, { status: 'completed', providerId: ctx.doctor.id });
    const completedEpisode = await prisma.careEpisode.create({
      data: {
        organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: ctx.patientId,
        appointment_id: completed.id, responsible_provider_id: ctx.doctor.id, booked_provider_id: ctx.doctor.id,
        responsible_receptionist_id: ctx.receptionist.id, status: 'active',
      },
    });
    expect((await reassign(completedEpisode.id, ctx.ownerToken, {
      expected_revision: completedEpisode.revision, target_user_id: ctx.otherDoctor.id, idempotency_key: key('completed'),
      reason_category: 'coverage', reason,
    })).status).toBe(409);

    const { episode } = await waitingVisit(ctx, ctx.doctor.id);
    expect((await reassign(episode.id, ctx.ownerToken, {
      expected_revision: episode.revision, target_user_id: ctx.doctor.id, idempotency_key: key('same'),
      reason_category: 'coverage', reason,
    })).status).toBe(409);
  }, 60_000);

  it('offers the manager himself among the provider targets, and only when he is a provider', async () => {
    const { appointment } = await waitingVisit(ctx, ctx.doctor.id);
    const owner = await request(app).get('/api/v1/care-episodes/assignment-targets')
      .query({ parent_type: 'appointment', parent_id: appointment.id, kind: 'provider' }).set(bearer(ctx.ownerToken));
    expect(owner.status).toBe(200);
    expect(owner.body.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: managerId }), expect.objectContaining({ id: ctx.otherDoctor.id }),
    ]));

    const admin = await createUserWithRoles(app, ctx, ['admin']);
    const adminTargets = await request(app).get('/api/v1/care-episodes/assignment-targets')
      .query({ parent_type: 'appointment', parent_id: appointment.id, kind: 'provider' }).set(bearer(admin.token));
    expect(adminTargets.status).toBe(200);
    expect(adminTargets.body.data.map((person: { id: string }) => person.id)).not.toContain(admin.userId);
  }, 60_000);

  it('gives the manager his own control and never the doctor\'s own transfer', async () => {
    const { appointment, episode } = await waitingVisit(ctx, ctx.doctor.id);
    const managerContext = await request(app).get(`/api/v1/care-episodes/appointments/${appointment.id}/assignment-context`)
      .set(bearer(ctx.ownerToken));
    expect(managerContext.status).toBe(200);
    expect(managerContext.body.data.episode_id).toBe(episode.id);
    // The desk seat is filled by an active receptionist, so `resolve_assignment` (a missing desk seat) is not offered;
    // `offer_provider` is the responsible doctor's own control and the manager is not that doctor.
    expect(managerContext.body.data.capabilities).toEqual({
      offer_provider: false, handover_desk: false, resolve_assignment: false, reassign_provider: true,
    });

    const doctorContext = await request(app).get(`/api/v1/care-episodes/appointments/${appointment.id}/assignment-context`)
      .set(bearer(ctx.doctor.token));
    expect(doctorContext.status).toBe(200);
    expect(doctorContext.body.data.capabilities).toEqual({
      offer_provider: true, handover_desk: false, resolve_assignment: false, reassign_provider: false,
    });
  }, 60_000);
});
