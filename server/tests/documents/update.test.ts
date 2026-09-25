import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { msg } from '../setup/i18n';
import { seedDocumentsContext, uploadAs, pdf, jpeg, type DocumentsContext } from './fixtures';

describe('PUT /documents/:id (US3)', () => {
  let ctx: DocumentsContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedDocumentsContext(app);
  });
  afterAll(disconnectDb);

  const upload = async (fields: Record<string, unknown>, buffer = pdf(), name = 'x.pdf') =>
    (await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, ...fields }, { buffer, name })).body.data;

  it('changes category/title/description/teeth and returns the DTO', async () => {
    const doc = await upload({ category: 'other' });
    const res = await request(app)
      .put(`/api/v1/documents/${doc.id}`)
      .set(bearer(ctx.doctorToken))
      .send({ category: 'lab_report', title: 'Blood test', description: 'CBC' });
    expect(res.status).toBe(200);
    expect(res.body.data.category).toBe('lab_report');
    expect(res.body.data.title).toBe('Blood test');
    expect(res.body.data.description).toBe('CBC');
  });

  it('title: null clears it', async () => {
    const doc = await upload({ category: 'other', title: 'Has title' });
    const res = await request(app).put(`/api/v1/documents/${doc.id}`).set(bearer(ctx.doctorToken)).send({ title: null });
    expect(res.status).toBe(200);
    expect(res.body.data.title).toBeNull();
  });

  it('xray with teeth [13,14] -> photo keeps teeth, -> scan clears them', async () => {
    const doc = await upload({ category: 'xray', tooth_numbers: [13, 14] }, jpeg(), 'x.jpg');
    const toPhoto = await request(app).put(`/api/v1/documents/${doc.id}`).set(bearer(ctx.doctorToken)).send({ category: 'photo' });
    expect(toPhoto.body.data.tooth_numbers).toEqual([13, 14]);

    const toScan = await request(app).put(`/api/v1/documents/${doc.id}`).set(bearer(ctx.doctorToken)).send({ category: 'scan' });
    expect(toScan.body.data.tooth_numbers).toEqual([]);
  });

  it('scan + tooth_numbers [3] -> 400 document_teeth_not_allowed', async () => {
    const doc = await upload({ category: 'scan' });
    const res = await request(app).put(`/api/v1/documents/${doc.id}`).set(bearer(ctx.doctorToken)).send({ tooth_numbers: [3] });
    expect(res.status).toBe(400);
    expect(res.body.error.some((e: { field: string; message: string }) => e.field === 'tooth_numbers')).toBe(true);
  });

  it('is_private change by a provider/owner is stored; by the assistant is 403', async () => {
    const doc = await upload({ category: 'other' });
    const ok = await request(app).put(`/api/v1/documents/${doc.id}`).set(bearer(ctx.doctorToken)).send({ is_private: true });
    expect(ok.status).toBe(200);
    expect(ok.body.data.is_private).toBe(true);

    const doc2 = await upload({ category: 'other' });
    const forbidden = await request(app).put(`/api/v1/documents/${doc2.id}`).set(bearer(ctx.assistantToken)).send({ is_private: true });
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.message).toBe(msg('errors.document_private_forbidden'));
  });

  it('the assistant sending is_private:false on a public document is a no-op 200', async () => {
    const doc = await upload({ category: 'other' });
    const res = await request(app).put(`/api/v1/documents/${doc.id}`).set(bearer(ctx.assistantToken)).send({ is_private: false });
    expect(res.status).toBe(200);
  });

  it('keys patient_id, file_name, mime_type, uploaded_by, archived_at in the body are ignored', async () => {
    const doc = await upload({ category: 'other' });
    const res = await request(app)
      .put(`/api/v1/documents/${doc.id}`)
      .set(bearer(ctx.doctorToken))
      .send({ patient_id: '00000000-0000-4000-8000-000000000000', file_name: 'hack.pdf', mime_type: 'x/y', uploaded_by: 'nope', archived_at: new Date().toISOString() });
    expect(res.status).toBe(200);
    expect(res.body.data.patient_id).toBe(ctx.activePatientId);
    expect(res.body.data.file_name).toBe('x.pdf');
    expect(res.body.data.mime_type).toBe('application/pdf');
    expect(res.body.data.uploaded_by).toBe(ctx.doctorUserId);
    expect(res.body.data.archived_at).toBeNull();
  });

  it('PUT on an archived document -> 409 document_archived', async () => {
    const doc = await upload({ category: 'other' });
    await request(app).delete(`/api/v1/documents/${doc.id}`).set(bearer(ctx.doctorToken));
    const res = await request(app).put(`/api/v1/documents/${doc.id}`).set(bearer(ctx.doctorToken)).send({ title: 'x' });
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(msg('errors.document_archived'));
  });

  it('the receptionist is refused with 403', async () => {
    const doc = await upload({ category: 'other' });
    const res = await request(app).put(`/api/v1/documents/${doc.id}`).set(bearer(ctx.receptionistToken)).send({ title: 'x' });
    expect(res.status).toBe(403);
  });

  it('PUT on a document of an inactive patient -> 200 (FR-008a)', async () => {
    const doc = (await uploadAs(app, ctx.doctorToken, { patient_id: ctx.inactivePatientId, category: 'other' }, { buffer: pdf(), name: 'i.pdf' })).body.data;
    const res = await request(app).put(`/api/v1/documents/${doc.id}`).set(bearer(ctx.doctorToken)).send({ title: 'ok' });
    expect(res.status).toBe(200);
  });
});
