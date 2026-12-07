jest.mock('../../src/config/env', () => ({
  ...jest.requireActual('../../src/config/env'),
  CARE_EPISODE_POLICY_MODE: 'strict',
}));

import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';
import { uploadAs, pdf } from '../documents/fixtures';

describe('care episode emergency takeover integration policy', () => {
  let ctx: CycleContext;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    const permission = await prisma.permission.findFirstOrThrow({ where: { resource: 'care_episodes', action: 'takeover' } });
    await prisma.rolePermission.upsert({
      where: { role_id_permission_id: { role_id: ctx.roles.doctor, permission_id: permission.id } },
      update: { scope: 'all' },
      create: { organization_id: ctx.organizationId, role_id: ctx.roles.doctor, permission_id: permission.id, scope: 'all' },
    });
  }, 60_000);
  afterAll(disconnectDb);

  it('lists eligible same-branch targets and lets a targeted doctor accept an offer from the dashboard inbox', async () => {
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: ctx.patientId, chief_complaint: 'Assignment workflow test' });
    const context = await request(app).get(`/api/v1/care-episodes/encounters/${visit.id}/assignment-context`)
      .set(bearer(ctx.doctor.token));
    expect(context.status).toBe(200);
    expect(context.body.data).toMatchObject({ episode_id: expect.any(String), revision: 1, capabilities: { offer_provider: true } });
    expect(JSON.stringify(context.body.data)).not.toContain('Assignment workflow test');
    const appointmentContext = await request(app).get(`/api/v1/care-episodes/appointments/${visit.appointment_id}/assignment-context`)
      .set(bearer(ctx.doctor.token));
    expect(appointmentContext.status).toBe(200);
    expect(appointmentContext.body.data).toMatchObject({ parent_type: 'appointment', parent_id: visit.appointment_id });

    const targets = await request(app).get('/api/v1/care-episodes/assignment-targets')
      .query({ parent_type: 'encounter', parent_id: visit.id, kind: 'provider' }).set(bearer(ctx.doctor.token));
    if (targets.status !== 200) throw new Error(JSON.stringify(targets.body));
    expect(targets.status).toBe(200);
    expect(targets.body.data.map((user: { id: string }) => user.id)).toContain(ctx.otherDoctor.id);
    expect(targets.body.data.map((user: { id: string }) => user.id)).not.toContain(ctx.doctor.id);

    const input = {
      expected_revision: 1, target_user_id: ctx.otherDoctor.id, idempotency_key: 'provider-offer-workflow-0001',
      reason_category: 'coverage', reason: 'Covering the next part of the scheduled visit',
    };
    const created = await request(app).post(`/api/v1/care-episodes/encounters/${visit.id}/provider-transfers`)
      .set(bearer(ctx.doctor.token)).send(input);
    expect(created.status).toBe(200);
    const inbox = await request(app).get('/api/v1/care-episodes/transfers/mine').set(bearer(ctx.otherDoctor.token));
    expect(inbox.status).toBe(200);
    expect(inbox.body.data).toEqual(expect.arrayContaining([expect.objectContaining({ id: created.body.data.id, is_target: true })]));
    expect(JSON.stringify(inbox.body.data)).not.toContain('Assignment workflow test');

    const accepted = await request(app).post(`/api/v1/care-episodes/transfers/${created.body.data.id}/accept`)
      .set(bearer(ctx.otherDoctor.token)).send({});
    if (accepted.status !== 200) throw new Error(JSON.stringify(accepted.body));
    expect(accepted.status).toBe(200);
    expect(accepted.body.data).toMatchObject({ status: 'accepted', revision: 2 });
    expect((await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).provider_id).toBe(ctx.otherDoctor.id);
    const afterAssignment = await request(app).get(`/api/v1/care-episodes/encounters/${visit.id}/assignment-context`)
      .set(bearer(ctx.otherDoctor.token));
    expect(afterAssignment.status).toBe(200);
    expect(afterAssignment.body.data.assignment_history).toEqual(expect.arrayContaining([expect.objectContaining({
      mode: 'provider_transfer', responsibility_revision: 2, reason: input.reason,
    })]));
  });

  it('atomically transfers the active visit, revokes the prior doctor, preserves booking identity and replays idempotently', async () => {
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: ctx.patientId, chief_complaint: 'Sensitive initial complaint' });
    const unauthorizedPerioCreate = await request(app).post(`/api/v1/patients/${ctx.patientId}/perio-exams`)
      .set(bearer(ctx.otherDoctor.token)).send({ encounter_id: visit.id });
    expect(unauthorizedPerioCreate.status).toBe(403);
    expect(await prisma.perioExam.count({ where: { encounter_id: visit.id } })).toBe(0);
    const draftResponse = await request(app).post(`/api/v1/encounters/${visit.id}/prescriptions`)
      .set(bearer(ctx.doctor.token)).send({ items: [], notes: 'Original responsible provider draft' });
    expect(draftResponse.status).toBe(201);
    const prescriptionDraft = draftResponse.body.data as { id: string; updated_at: string; notes: string };
    const documentResponse = await uploadAs(app, ctx.doctor.token, {
      patient_id: ctx.patientId, category: 'other', encounter_id: visit.id,
    }, { buffer: pdf(), name: 'visit-record.pdf' });
    expect(documentResponse.status).toBe(201);
    const linkedDocument = documentResponse.body.data as { id: string; title: string | null };
    const perioResponse = await request(app).post(`/api/v1/patients/${ctx.patientId}/perio-exams`)
      .set(bearer(ctx.doctor.token)).send({ encounter_id: visit.id });
    expect(perioResponse.status).toBe(201);
    const perioExam = perioResponse.body.data as { id: string };
    const context = await request(app).get(`/api/v1/care-episodes/encounters/${visit.id}/takeover-context`)
      .set(bearer(ctx.otherDoctor.token));
    if (context.status !== 200) throw new Error(JSON.stringify(context.body));
    expect(context.status).toBe(200);
    expect(context.body.data).toMatchObject({ encounter_id: visit.id, revision: 1, can_take_over: true });
    expect(JSON.stringify(context.body.data)).not.toContain('Sensitive initial complaint');

    const input = { expected_revision: 1, idempotency_key: 'emergency-takeover-0001', reason: 'Covering an urgent provider absence', confirm: true };
    const taken = await request(app).post(`/api/v1/care-episodes/encounters/${visit.id}/takeover`)
      .set(bearer(ctx.otherDoctor.token)).send(input);
    expect(taken.status).toBe(200);
    expect(taken.body.data).toMatchObject({ encounter_id: visit.id, responsible_provider_id: ctx.otherDoctor.id, revision: 2 });

    const [episode, encounter, appointment] = await Promise.all([
      prisma.careEpisode.findFirstOrThrow({ where: { encounter_id: visit.id } }),
      prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } }),
      prisma.appointment.findUniqueOrThrow({ where: { id: visit.appointment_id! } }),
    ]);
    expect(episode).toMatchObject({ responsible_provider_id: ctx.otherDoctor.id, booked_provider_id: ctx.doctor.id, revision: 2 });
    expect(encounter.provider_id).toBe(ctx.otherDoctor.id);
    expect(appointment.provider_id).toBe(ctx.otherDoctor.id);

    const oldDoctorWrite = await request(app).put(`/api/v1/encounters/${visit.id}`).set(bearer(ctx.doctor.token))
      .send({ chief_complaint: 'Attempt after takeover' });
    // The prior provider's own-scope read is now hidden by the existing endpoint contract.
    expect(oldDoctorWrite.status).toBe(404);
    expect((await prisma.encounter.findUniqueOrThrow({ where: { id: visit.id } })).chief_complaint).toBe('Sensitive initial complaint');
    const revokedPrescriptionWrite = await request(app).put(`/api/v1/prescriptions/${prescriptionDraft.id}`)
      .set(bearer(ctx.doctor.token)).send({ expected_updated_at: prescriptionDraft.updated_at, notes: 'Unauthorized after takeover' });
    expect(revokedPrescriptionWrite.status).toBe(404);
    expect((await prisma.prescription.findUniqueOrThrow({ where: { id: prescriptionDraft.id } })).notes).toBe('Original responsible provider draft');
    const revokedDocumentWrite = await request(app).put(`/api/v1/documents/${linkedDocument.id}`)
      .set(bearer(ctx.doctor.token)).send({ title: 'Unauthorized document edit' });
    expect(revokedDocumentWrite.status).toBe(403);
    expect((await prisma.document.findUniqueOrThrow({ where: { id: linkedDocument.id } })).title).toBe(linkedDocument.title);
    const revokedPerioWrite = await request(app).put(`/api/v1/perio-exams/${perioExam.id}/teeth/11`)
      .set(bearer(ctx.doctor.token)).send({ notes: 'Unauthorized after takeover' });
    expect(revokedPerioWrite.status).toBe(403);

    const currentDoctorWrite = await request(app).put(`/api/v1/encounters/${visit.id}`).set(bearer(ctx.otherDoctor.token))
      .send({ chief_complaint: 'Continued under current provider' });
    expect(currentDoctorWrite.status).toBe(200);
    const currentPrescriptionWrite = await request(app).put(`/api/v1/prescriptions/${prescriptionDraft.id}`)
      .set(bearer(ctx.otherDoctor.token)).send({ expected_updated_at: prescriptionDraft.updated_at, notes: 'Continued under current provider' });
    expect(currentPrescriptionWrite.status).toBe(200);
    const currentDocumentWrite = await request(app).put(`/api/v1/documents/${linkedDocument.id}`)
      .set(bearer(ctx.otherDoctor.token)).send({ title: 'Updated by current responsible provider' });
    expect(currentDocumentWrite.status).toBe(200);
    const currentPerioWrite = await request(app).put(`/api/v1/perio-exams/${perioExam.id}/teeth/11`)
      .set(bearer(ctx.otherDoctor.token)).send({ notes: 'Updated by current responsible provider' });
    expect(currentPerioWrite.status).toBe(200);

    const replay = await request(app).post(`/api/v1/care-episodes/encounters/${visit.id}/takeover`)
      .set(bearer(ctx.otherDoctor.token)).send(input);
    expect(replay.status).toBe(200);
    expect(replay.body.data).toMatchObject({ responsible_provider_id: ctx.otherDoctor.id, revision: 2 });
    expect(await prisma.careEpisodeAssignmentHistory.count({ where: { episode_id: episode.id, idempotency_key: input.idempotency_key } })).toBe(1);
  });
});
