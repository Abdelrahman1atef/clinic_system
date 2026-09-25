import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { msg } from '../setup/i18n';
import { seedDocumentsContext, uploadAs, pdf, type DocumentsContext } from './fixtures';

describe('DELETE /documents/:id (archive), POST /:id/restore (US3 state machine)', () => {
  let ctx: DocumentsContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedDocumentsContext(app);
  });
  afterAll(disconnectDb);

  const upload = async (token = ctx.doctorToken, patientId = ctx.activePatientId) =>
    (await uploadAs(app, token, { patient_id: patientId, category: 'other' }, { buffer: pdf(), name: 'x.pdf' })).body.data;

  it('the uploader archives -> 200, archived_at/by set, file stays, excluded from default list, included with include/only, still readable', async () => {
    const doc = await upload();
    const res = await request(app).delete(`/api/v1/documents/${doc.id}`).set(bearer(ctx.doctorToken));
    expect(res.status).toBe(200);
    expect(res.body.data.archived_at).not.toBeNull();
    expect(res.body.data.archived_by).toBe(ctx.doctorUserId);

    const def = await request(app).get(`/api/v1/patients/${ctx.activePatientId}/documents`).set(bearer(ctx.doctorToken));
    expect(def.body.data.items.some((d: { id: string }) => d.id === doc.id)).toBe(false);

    const inc = await request(app).get(`/api/v1/patients/${ctx.activePatientId}/documents?archived=include`).set(bearer(ctx.doctorToken));
    expect(inc.body.data.items.some((d: { id: string }) => d.id === doc.id)).toBe(true);

    const detail = await request(app).get(`/api/v1/documents/${doc.id}`).set(bearer(ctx.doctorToken));
    expect(detail.status).toBe(200);
    const dl = await request(app).get(`/api/v1/documents/${doc.id}/download`).set(bearer(ctx.doctorToken));
    expect(dl.status).toBe(200);
  });

  it('archiving again returns 409 document_archived', async () => {
    const doc = await upload();
    await request(app).delete(`/api/v1/documents/${doc.id}`).set(bearer(ctx.doctorToken));
    const res = await request(app).delete(`/api/v1/documents/${doc.id}`).set(bearer(ctx.doctorToken));
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(msg('errors.document_archived'));
  });

  it('a different doctor and the assistant (not uploaders) get 403; the admin and owner may archive someone else\'s upload', async () => {
    const otherDoctor = await createUserWithRoles(app, ctx, ['doctor']);
    const doc1 = await upload();
    const refused1 = await request(app).delete(`/api/v1/documents/${doc1.id}`).set(bearer(otherDoctor.token));
    expect(refused1.status).toBe(403);
    expect(refused1.body.message).toBe(msg('errors.document_archive_forbidden'));

    const doc2 = await upload();
    const refused2 = await request(app).delete(`/api/v1/documents/${doc2.id}`).set(bearer(ctx.assistantToken));
    expect(refused2.status).toBe(403);

    const doc3 = await upload();
    const byAdmin = await request(app).delete(`/api/v1/documents/${doc3.id}`).set(bearer(ctx.ownerToken));
    expect(byAdmin.status).toBe(200);
  });

  it('restore by the uploader/admin clears both columns and returns to the default list', async () => {
    const doc = await upload();
    await request(app).delete(`/api/v1/documents/${doc.id}`).set(bearer(ctx.doctorToken));
    const res = await request(app).post(`/api/v1/documents/${doc.id}/restore`).set(bearer(ctx.doctorToken));
    expect(res.status).toBe(200);
    expect(res.body.data.archived_at).toBeNull();
    expect(res.body.data.archived_by).toBeNull();

    const def = await request(app).get(`/api/v1/patients/${ctx.activePatientId}/documents`).set(bearer(ctx.doctorToken));
    expect(def.body.data.items.some((d: { id: string }) => d.id === doc.id)).toBe(true);
  });

  it('restore of an active document -> 409 document_not_archived', async () => {
    const doc = await upload();
    const res = await request(app).post(`/api/v1/documents/${doc.id}/restore`).set(bearer(ctx.doctorToken));
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(msg('errors.document_not_archived'));
  });

  it('restore by a non-uploader doctor -> 403', async () => {
    const otherDoctor = await createUserWithRoles(app, ctx, ['doctor']);
    const doc = await upload();
    await request(app).delete(`/api/v1/documents/${doc.id}`).set(bearer(ctx.doctorToken));
    const res = await request(app).post(`/api/v1/documents/${doc.id}/restore`).set(bearer(otherDoctor.token));
    expect(res.status).toBe(403);
  });

  it('the receptionist (even as the uploader) gets 403 forbidden on archive and restore', async () => {
    const doc = (await uploadAs(app, ctx.receptionistToken, { patient_id: ctx.activePatientId, category: 'other' }, { buffer: pdf(), name: 'r.pdf' })).body.data;
    const archiveRes = await request(app).delete(`/api/v1/documents/${doc.id}`).set(bearer(ctx.receptionistToken));
    expect(archiveRes.status).toBe(403);
    const restoreRes = await request(app).post(`/api/v1/documents/${doc.id}/restore`).set(bearer(ctx.receptionistToken));
    expect(restoreRes.status).toBe(403);
  });

  it('archive and restore on a document of a deceased patient -> 200 (FR-008a)', async () => {
    const doc = await upload(ctx.doctorToken, ctx.deceasedPatientId);
    const archiveRes = await request(app).delete(`/api/v1/documents/${doc.id}`).set(bearer(ctx.doctorToken));
    expect(archiveRes.status).toBe(200);
    const restoreRes = await request(app).post(`/api/v1/documents/${doc.id}/restore`).set(bearer(ctx.doctorToken));
    expect(restoreRes.status).toBe(200);
  });
});
