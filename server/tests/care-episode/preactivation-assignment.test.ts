jest.mock('../../src/config/env', () => ({
  ...jest.requireActual('../../src/config/env'),
  CARE_EPISODE_POLICY_MODE: 'legacy',
}));

import request from 'supertest';
import app from '../../src/app';
import { bearer } from '../setup/auth';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { startAudit } from '../setup/audit';
import { createAppointment, seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

describe('pre-activation missing-assignment resolution', () => {
  let ctx: CycleContext;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    const acceptPermission = await prisma.permission.findFirstOrThrow({ where: { resource: 'care_episodes', action: 'accept_transfer' } });
    await prisma.rolePermission.upsert({
      where: { role_id_permission_id: { role_id: ctx.roles.receptionist, permission_id: acceptPermission.id } },
      update: { scope: 'all' },
      create: { organization_id: ctx.organizationId, role_id: ctx.roles.receptionist, permission_id: acceptPermission.id, scope: 'all' },
    });
  }, 60_000);
  afterAll(disconnectDb);

  it('serializes two acceptances for a scheduled appointment and records one desk change', async () => {
    const appointment = await createAppointment(ctx);
    const episode = await prisma.careEpisode.create({ data: {
      organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: ctx.patientId,
      appointment_id: appointment.id, responsible_provider_id: ctx.doctor.id, booked_provider_id: ctx.doctor.id,
      status: 'assignment_required',
    } });
    const parent = `/api/v1/care-episodes/appointments/${appointment.id}`;
    const context = await request(app).get(`${parent}/assignment-context`).set(bearer(ctx.ownerToken));
    expect(context.body.data.capabilities).toEqual({ resolve_assignment: true, offer_provider: false, handover_desk: false, reassign_provider: false });
    const offer = await request(app).post(`${parent}/resolve-assignment`).set(bearer(ctx.ownerToken)).send({
      expected_revision: episode.revision, target_user_id: ctx.receptionist.id,
      idempotency_key: 'legacy-appointment-desk-0001', reason_category: 'missing_assignment',
      reason: 'Desk assignment missing from appointment record', evidence_reference: 'staffing-register-appointment',
    });
    expect(offer.status).toBe(200);
    const accept = () => request(app).post(`/api/v1/care-episodes/transfers/${offer.body.data.id}/accept`)
      .set(bearer(ctx.receptionist.token)).send({});
    const responses = await Promise.all([accept(), accept()]);
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(await prisma.careEpisode.findUniqueOrThrow({ where: { id: episode.id } })).toMatchObject({
      responsible_receptionist_id: ctx.receptionist.id, responsible_provider_id: ctx.doctor.id,
      booked_provider_id: ctx.doctor.id, revision: episode.revision + 1, status: 'active',
    });
    expect(await prisma.careEpisodeAssignmentHistory.count({ where: { episode_id: episode.id } })).toBe(1);
  }, 60_000);

  it('allows only an evidenced manager offer and incoming receptionist acceptance while policy remains legacy', async () => {
    const policy = await request(app).get('/api/v1/care-episodes/policy').set(bearer(ctx.doctor.token));
    expect(policy.status).toBe(200);
    expect(policy.body.data).toEqual({ strict: false });

    const visit = await startVisit(app, ctx.doctor.token, { patient_id: ctx.patientId, chief_complaint: 'Private clinical detail' });
    const episode = await prisma.careEpisode.findFirstOrThrow({ where: { encounter_id: visit.id } });
    await prisma.careEpisode.update({ where: { id: episode.id }, data: { responsible_receptionist_id: null, status: 'assignment_required' } });

    const context = await request(app).get(`/api/v1/care-episodes/encounters/${visit.id}/assignment-context`).set(bearer(ctx.ownerToken));
    expect(context.status).toBe(200);
    expect(context.body.data).toMatchObject({ status: 'assignment_required', capabilities: { resolve_assignment: true } });
    expect(context.body.data.pending_offers).toEqual([]);
    expect(context.body.data.assignment_history).toEqual([]);
    expect(JSON.stringify(context.body.data)).not.toContain('Private clinical detail');

    const candidates = await request(app).get('/api/v1/care-episodes/assignment-targets')
      .query({ parent_type: 'encounter', parent_id: visit.id, kind: 'receptionist' }).set(bearer(ctx.ownerToken));
    expect(candidates.status).toBe(200);
    expect(candidates.body.data).toEqual(expect.arrayContaining([expect.objectContaining({ id: ctx.receptionist.id })]));

    const unauthorizedProviderOffer = await request(app).post(`/api/v1/care-episodes/encounters/${visit.id}/provider-transfers`)
      .set(bearer(ctx.doctor.token)).send({ expected_revision: episode.revision, target_user_id: ctx.otherDoctor.id,
        idempotency_key: 'legacy-provider-transfer-0001', reason_category: 'coverage', reason: 'Temporary clinical coverage needed' });
    expect(unauthorizedProviderOffer.status).toBe(409);
    expect(await prisma.careEpisodeTransferOffer.count({ where: { episode_id: episode.id } })).toBe(0);

    const reason = 'Assigning an available receptionist before responsibility enforcement';
    const evidence = 'staffing-register-2026-12-13';
    const missingEvidence = await request(app).post(`/api/v1/care-episodes/encounters/${visit.id}/resolve-assignment`)
      .set(bearer(ctx.ownerToken)).send({ expected_revision: episode.revision, target_user_id: ctx.receptionist.id,
        idempotency_key: 'legacy-no-evidence-0001', reason_category: 'missing_assignment', reason });
    expect(missingEvidence.status).toBe(409);
    expect(await prisma.careEpisodeTransferOffer.count({ where: { episode_id: episode.id } })).toBe(0);
    const offerPath = `/api/v1/care-episodes/encounters/${visit.id}/resolve-assignment`;
    const input = { expected_revision: episode.revision, target_user_id: ctx.receptionist.id,
      idempotency_key: 'legacy-resolve-desk-assignment-0001', reason_category: 'missing_assignment', reason,
      evidence_reference: evidence };
    const created = await request(app).post(offerPath).set(bearer(ctx.ownerToken)).send(input);
    expect(created.status).toBe(200);
    expect(created.body.data.status).toBe('pending');
    const replay = await request(app).post(offerPath).set(bearer(ctx.ownerToken)).send(input);
    expect(replay.body.data).toEqual(created.body.data);
    expect((await request(app).post(offerPath).set(bearer(ctx.ownerToken))
      .send({ ...input, evidence_reference: 'different-evidence' })).status).toBe(409);
    expect(await prisma.careEpisodeTransferOffer.count({ where: { episode_id: episode.id } })).toBe(1);

    const inbox = await request(app).get('/api/v1/care-episodes/transfers/mine').set(bearer(ctx.receptionist.token));
    expect(inbox.status).toBe(200);
    expect(inbox.body.data).toContainEqual(expect.objectContaining({ id: created.body.data.id, reason_category: 'missing_assignment', is_target: true }));

    const acceptPath = `/api/v1/care-episodes/transfers/${created.body.data.id}/accept`;
    expect((await request(app).post(acceptPath).set(bearer(ctx.ownerToken)).send({})).status).toBe(403);
    // Simulate a desk assignment restored while the request is pending, even without a revision change.
    await prisma.careEpisode.update({ where: { id: episode.id }, data: { responsible_receptionist_id: ctx.receptionist.id } });
    expect((await request(app).post(acceptPath).set(bearer(ctx.receptionist.token)).send({})).status).toBe(409);
    expect(await prisma.careEpisodeAssignmentHistory.count({ where: { episode_id: episode.id, mode: 'missing_assignment_resolution' } })).toBe(0);
    await prisma.careEpisode.update({ where: { id: episode.id }, data: { responsible_receptionist_id: null } });
    const accepted = await request(app).post(acceptPath)
      .set(bearer(ctx.receptionist.token)).send({});
    expect(accepted.status).toBe(200);
    expect(accepted.body.data).toMatchObject({ status: 'accepted', revision: episode.revision + 1 });
    expect((await request(app).get(`/api/v1/care-episodes/encounters/${visit.id}/assignment-context`)
      .set(bearer(ctx.ownerToken))).status).toBe(409);
    expect((await request(app).post(acceptPath).set(bearer(ctx.receptionist.token)).send({})).status).toBe(409);
    expect(await prisma.careEpisode.findUniqueOrThrow({ where: { id: episode.id } })).toMatchObject({
      responsible_provider_id: ctx.doctor.id, responsible_receptionist_id: ctx.receptionist.id,
      status: 'active', revision: episode.revision + 1,
    });
    expect(await prisma.careEpisodeAssignmentHistory.findFirst({ where: { episode_id: episode.id, mode: 'missing_assignment_resolution' } })).toMatchObject({
      reason, evidence_reference: evidence, responsibility_revision: episode.revision + 1,
    });
  }, 60_000);
});
