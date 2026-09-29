import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb, prisma } from '../setup/db';
import { bearer } from '../setup/auth';
import { seedDocumentsContext, uploadAs, jpeg, pdf, type DocumentsContext } from './fixtures';

/** 015 R17 — GET /patients/:id/documents/tooth-counts (S012-12, FR-012). */
describe('GET /patients/:id/documents/tooth-counts', () => {
  let ctx: DocumentsContext;
  const counts = (token: string) => request(app).get(`/api/v1/patients/${ctx.activePatientId}/documents/tooth-counts`).set(bearer(token));

  beforeAll(async () => {
    await resetDb();
    ctx = await seedDocumentsContext(app);
    await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'xray', tooth_numbers: [14, 15] }, { buffer: jpeg(), name: 'a.jpg' });
    await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'xray', tooth_numbers: [14] }, { buffer: jpeg(), name: 'b.jpg' });
  });
  afterAll(disconnectDb);

  it('counts documents per tooth across two X-rays', async () => {
    const res = await counts(ctx.doctorToken);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ counts: { '14': 2, '15': 1 } });
  });

  it('does not count archived documents or other categories', async () => {
    const archived = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'photo', tooth_numbers: [20] }, { buffer: jpeg(), name: 'c.jpg' });
    await prisma.document.update({ where: { id: archived.body.data.id }, data: { archived_at: new Date(), archived_by: ctx.doctorUserId } });
    const lab = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'lab_report' }, { buffer: pdf(), name: 'lab.pdf' });
    await prisma.document.update({ where: { id: lab.body.data.id }, data: { tooth_numbers: [30] } });

    const res = await counts(ctx.doctorToken);
    expect(res.body.data.counts['20']).toBeUndefined();
    expect(res.body.data.counts['30']).toBeUndefined();
  });

  it('counts a private X-ray for a provider but not for the assistant', async () => {
    await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'xray', tooth_numbers: [8], is_private: true }, { buffer: jpeg(), name: 'p.jpg' });
    expect((await counts(ctx.doctorToken)).body.data.counts['8']).toBe(1);
    const asst = await counts(ctx.assistantToken);
    expect(asst.status).toBe(200);
    expect(asst.body.data.counts['8']).toBeUndefined();
  });

  it('refuses a receptionist with 403', async () => {
    expect((await counts(ctx.receptionistToken)).status).toBe(403);
  });

  it('404s an unknown patient', async () => {
    const res = await request(app).get('/api/v1/patients/00000000-0000-4000-8000-000000000000/documents/tooth-counts').set(bearer(ctx.doctorToken));
    expect(res.status).toBe(404);
  });
});
