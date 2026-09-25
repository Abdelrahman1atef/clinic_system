import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb, prisma } from '../setup/db';
import { bearer } from '../setup/auth';
import { msg } from '../setup/i18n';
import { seedDocumentsContext, uploadAs, pdf, type DocumentsContext } from './fixtures';

describe('Encounter link (US4)', () => {
  let ctx: DocumentsContext;
  let inProgressEncounterId: string;
  let completedEncounterId: string;
  let cancelledEncounterId: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedDocumentsContext(app);

    const inProgress = await prisma.encounter.create({
      data: {
        branch_id: ctx.branchId, patient_id: ctx.activePatientId, provider_id: ctx.doctorUserId,
        encounter_number: 'ENC-DOC-1', encounter_date: new Date(), created_by: ctx.doctorUserId, status: 'in_progress',
      },
    });
    const completed = await prisma.encounter.create({
      data: {
        branch_id: ctx.branchId, patient_id: ctx.activePatientId, provider_id: ctx.doctorUserId,
        encounter_number: 'ENC-DOC-2', encounter_date: new Date(), created_by: ctx.doctorUserId, status: 'completed',
      },
    });
    const cancelled = await prisma.encounter.create({
      data: {
        branch_id: ctx.branchId, patient_id: ctx.activePatientId, provider_id: ctx.doctorUserId,
        encounter_number: 'ENC-DOC-3', encounter_date: new Date(), created_by: ctx.doctorUserId, status: 'cancelled',
      },
    });
    inProgressEncounterId = inProgress.id;
    completedEncounterId = completed.id;
    cancelledEncounterId = cancelled.id;
  });
  afterAll(disconnectDb);

  it('upload with encounter_id of an in-progress visit succeeds, the encounter row unchanged', async () => {
    const before = await prisma.encounter.findUniqueOrThrow({ where: { id: inProgressEncounterId } });
    const res = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other', encounter_id: inProgressEncounterId }, { buffer: pdf(), name: 'e1.pdf' });
    expect(res.status).toBe(201);
    expect(res.body.data.encounter.id).toBe(inProgressEncounterId);
    const after = await prisma.encounter.findUniqueOrThrow({ where: { id: inProgressEncounterId } });
    expect(after.updated_at.getTime()).toBe(before.updated_at.getTime());
  });

  it('upload with encounter_id of a completed visit succeeds', async () => {
    const res = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other', encounter_id: completedEncounterId }, { buffer: pdf(), name: 'e2.pdf' });
    expect(res.status).toBe(201);
  });

  it('another patient\'s / unknown encounter -> 400 field encounter_id document_encounter_mismatch', async () => {
    const otherPatientEncounter = await prisma.encounter.create({
      data: {
        branch_id: ctx.branchId, patient_id: ctx.inactivePatientId, provider_id: ctx.doctorUserId,
        encounter_number: 'ENC-DOC-OTHER', encounter_date: new Date(), created_by: ctx.doctorUserId, status: 'in_progress',
      },
    });
    const res1 = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other', encounter_id: otherPatientEncounter.id }, { buffer: pdf(), name: 'e3.pdf' });
    expect(res1.status).toBe(400);
    expect(res1.body.error.some((e: { field: string; message: string }) => e.field === 'encounter_id' && e.message === msg('errors.document_encounter_mismatch'))).toBe(true);

    const res2 = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other', encounter_id: '00000000-0000-4000-8000-000000000000' }, { buffer: pdf(), name: 'e4.pdf' });
    expect(res2.status).toBe(400);
  });

  it('cancelled encounter -> 400 document_encounter_cancelled', async () => {
    const res = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other', encounter_id: cancelledEncounterId }, { buffer: pdf(), name: 'e5.pdf' });
    expect(res.status).toBe(400);
    expect(res.body.error.some((e: { field: string; message: string }) => e.field === 'encounter_id' && e.message === msg('errors.document_encounter_cancelled'))).toBe(true);
  });

  it('PUT { encounter_id } links, { encounter_id: null } unlinks', async () => {
    const uploaded = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other' }, { buffer: pdf(), name: 'e6.pdf' });
    const link = await request(app).put(`/api/v1/documents/${uploaded.body.data.id}`).set(bearer(ctx.doctorToken)).send({ encounter_id: inProgressEncounterId });
    expect(link.status).toBe(200);
    expect(link.body.data.encounter.id).toBe(inProgressEncounterId);

    const unlink = await request(app).put(`/api/v1/documents/${uploaded.body.data.id}`).set(bearer(ctx.doctorToken)).send({ encounter_id: null });
    expect(unlink.status).toBe(200);
    expect(unlink.body.data.encounter).toBeNull();
  });

  it('list ?encounter_id= returns only that visit\'s documents; DTO carries the encounter ref', async () => {
    const res = await request(app).get(`/api/v1/patients/${ctx.activePatientId}/documents?encounter_id=${inProgressEncounterId}`).set(bearer(ctx.doctorToken));
    expect(res.status).toBe(200);
    expect(res.body.data.items.every((d: { encounter_id: string }) => d.encounter_id === inProgressEncounterId)).toBe(true);
    expect(res.body.data.items[0].encounter).toEqual(
      expect.objectContaining({ id: inProgressEncounterId, encounter_number: 'ENC-DOC-1' })
    );
  });
});
