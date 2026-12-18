import request from 'supertest';
import { randomUUID } from 'crypto';
import app from '../../src/app';
import { resetDb, disconnectDb, prisma } from '../setup/db';
import { bearer } from '../setup/auth';
import { msg } from '../setup/i18n';
import { seedDocumentsContext, uploadAs, pdf, jpeg, type DocumentsContext } from './fixtures';
import { storage } from '../../src/shared/storage';
import { logger } from '../../src/config/logger';

describe('GET /patients/:id/documents, GET /documents/:id, /download (US2)', () => {
  let ctx: DocumentsContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedDocumentsContext(app);
  });

  it('lists newest first with envelope { items, total, skip, take }, default take 20', async () => {
    for (let i = 0; i < 3; i++) {
      await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other' }, { buffer: pdf(), name: `r${i}.pdf` });
    }
    const res = await request(app).get(`/api/v1/patients/${ctx.activePatientId}/documents`).set(bearer(ctx.doctorToken));
    expect(res.status).toBe(200);
    expect(res.body.data.take).toBe(20);
    expect(res.body.data.skip).toBe(0);
    expect(res.body.data.total).toBeGreaterThanOrEqual(3);
    const dates = res.body.data.items.map((d: { created_at: string }) => d.created_at);
    expect([...dates].sort().reverse()).toEqual(dates);
  });

  it('take > 100 is refused with 400', async () => {
    const res = await request(app).get(`/api/v1/patients/${ctx.activePatientId}/documents?take=101`).set(bearer(ctx.doctorToken));
    expect(res.status).toBe(400);
  });

  it('filters by category', async () => {
    await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'lab_report' }, { buffer: pdf(), name: 'lab.pdf' });
    const res = await request(app).get(`/api/v1/patients/${ctx.activePatientId}/documents?category=lab_report`).set(bearer(ctx.doctorToken));
    expect(res.status).toBe(200);
    expect(res.body.data.items.every((d: { category: string }) => d.category === 'lab_report')).toBe(true);
  });

  it('excludes archived by default; includes with archived=include/only', async () => {
    const uploaded = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other' }, { buffer: pdf(), name: 'toArchive.pdf' });
    const id = uploaded.body.data.id;
    await prisma.document.update({ where: { id }, data: { archived_at: new Date(), archived_by: ctx.doctorUserId } });

    const def = await request(app).get(`/api/v1/patients/${ctx.activePatientId}/documents`).set(bearer(ctx.doctorToken));
    expect(def.body.data.items.some((d: { id: string }) => d.id === id)).toBe(false);

    const inc = await request(app).get(`/api/v1/patients/${ctx.activePatientId}/documents?archived=include`).set(bearer(ctx.doctorToken));
    expect(inc.body.data.items.some((d: { id: string }) => d.id === id)).toBe(true);

    const only = await request(app).get(`/api/v1/patients/${ctx.activePatientId}/documents?archived=only`).set(bearer(ctx.doctorToken));
    expect(only.body.data.items.every((d: { archived_at: string | null }) => d.archived_at !== null)).toBe(true);
    expect(only.body.data.items.some((d: { id: string }) => d.id === id)).toBe(true);
  });

  it('a patient of another organisation returns 404', async () => {
    const otherOrg = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Read Other', email: 'read-other@test.clinic', phone: '+966500003000' } });
    const otherBranch = await prisma.branch.create({ data: { organization_id: otherOrg.id, name: 'Main', code: 'MAIN', is_main: true } });
    const otherPatient = await prisma.patient.create({ data: { branch_id: otherBranch.id, patient_number: 'P-READ-OTHER', first_name: 'X', last_name: 'Y', phone: '+966500003001' } });
    const res = await request(app).get(`/api/v1/patients/${otherPatient.id}/documents`).set(bearer(ctx.doctorToken));
    expect(res.status).toBe(404);
  });

  it('documents uploaded at a second branch of the same org are listed (FR-013)', async () => {
    const secondBranch = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'Second', code: 'SECOND' } });
    const uploaded = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other' }, { buffer: pdf(), name: 'secondbranch.pdf' });
    // simulate a document uploaded from another branch (uploader's branch_id would differ)
    await prisma.document.update({ where: { id: uploaded.body.data.id }, data: { branch_id: secondBranch.id } });
    const res = await request(app).get(`/api/v1/patients/${ctx.activePatientId}/documents?take=100`).set(bearer(ctx.doctorToken));
    expect(res.body.data.items.some((d: { id: string }) => d.id === uploaded.body.data.id)).toBe(true);
  });

  it('GET /documents/:id returns the DocumentDto without file_path', async () => {
    const uploaded = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other' }, { buffer: pdf(), name: 'detail.pdf' });
    const res = await request(app).get(`/api/v1/documents/${uploaded.body.data.id}`).set(bearer(ctx.doctorToken));
    expect(res.status).toBe(200);
    expect(res.body.data.file_path).toBeUndefined();
    expect(res.body.data.id).toBe(uploaded.body.data.id);
  });

  it('/download returns byte-identical content with the required headers', async () => {
    const buf = pdf();
    const uploaded = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other' }, { buffer: buf, name: 'download.pdf' });
    const res = await request(app).get(`/api/v1/documents/${uploaded.body.data.id}/download`).set(bearer(ctx.doctorToken));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(Number(res.headers['content-length'])).toBe(buf.length);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(Buffer.from(res.body).equals(buf)).toBe(true);
  });

  it('Content-Disposition is attachment by default, inline with ?inline=true for JPEG/PNG/PDF only', async () => {
    const uploadedPdf = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other' }, { buffer: pdf(), name: 'cd.pdf' });
    const attach = await request(app).get(`/api/v1/documents/${uploadedPdf.body.data.id}/download`).set(bearer(ctx.doctorToken));
    expect(attach.headers['content-disposition']).toMatch(/^attachment/);

    const inline = await request(app).get(`/api/v1/documents/${uploadedPdf.body.data.id}/download?inline=true`).set(bearer(ctx.doctorToken));
    expect(inline.headers['content-disposition']).toMatch(/^inline/);
  });

  it('carries filename*=UTF-8 for an Arabic name', async () => {
    const uploaded = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other' }, { buffer: pdf(), name: 'ملف.pdf' });
    const res = await request(app).get(`/api/v1/documents/${uploaded.body.data.id}/download`).set(bearer(ctx.doctorToken));
    expect(res.headers['content-disposition']).toContain("filename*=UTF-8''");
  });

  it('a deleted stored file answers 404 document_file_unavailable and logs an error', async () => {
    const uploaded = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other' }, { buffer: jpeg(), name: 'gone.jpg' });
    const row = await prisma.document.findUniqueOrThrow({ where: { id: uploaded.body.data.id } });
    await storage().remove(row.file_path);

    const spy = jest.spyOn(logger, 'error').mockImplementation(() => logger);

    const res = await request(app).get(`/api/v1/documents/${uploaded.body.data.id}/download`).set(bearer(ctx.doctorToken));
    expect(res.status).toBe(404);
    expect(res.body.message).toBe(msg('errors.document_file_unavailable'));
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  it('the receptionist and the accountant are refused with 403 on list, detail and download', async () => {
    const uploaded = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other' }, { buffer: pdf(), name: 'refuse.pdf' });
    for (const token of [ctx.receptionistToken, ctx.accountantToken]) {
      expect((await request(app).get(`/api/v1/patients/${ctx.activePatientId}/documents`).set(bearer(token))).status).toBe(403);
      expect((await request(app).get(`/api/v1/documents/${uploaded.body.data.id}`).set(bearer(token))).status).toBe(403);
      expect((await request(app).get(`/api/v1/documents/${uploaded.body.data.id}/download`).set(bearer(token))).status).toBe(403);
    }
  });
});

describe('GET /patients/:id/documents?tooth= (US6)', () => {
  let ctx: DocumentsContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedDocumentsContext(app);
  });
  afterAll(disconnectDb);

  it('returns X-rays/photos tagged with the tooth, not archived, not others', async () => {
    const xray = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'xray', tooth_numbers: [29, 30, 31] }, { buffer: jpeg(), name: 'xr.jpg' });
    const photo = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'photo', tooth_numbers: [3, 30] }, { buffer: jpeg(), name: 'ph.jpg' });
    const other = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'xray', tooth_numbers: [3] }, { buffer: jpeg(), name: 'no.jpg' });

    const res = await request(app).get(`/api/v1/patients/${ctx.activePatientId}/documents?tooth=30`).set(bearer(ctx.doctorToken));
    const ids = res.body.data.items.map((d: { id: string }) => d.id);
    expect(ids).toContain(xray.body.data.id);
    expect(ids).toContain(photo.body.data.id);
    expect(ids).not.toContain(other.body.data.id);
  });

  it('tooth=33 is refused with 400', async () => {
    const res = await request(app).get(`/api/v1/patients/${ctx.activePatientId}/documents?tooth=33`).set(bearer(ctx.doctorToken));
    expect(res.status).toBe(400);
  });

  it('excludes archived documents tagged with the tooth by default', async () => {
    const uploaded = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'xray', tooth_numbers: [17] }, { buffer: jpeg(), name: 'archived.jpg' });
    await request(app).delete(`/api/v1/documents/${uploaded.body.data.id}`).set(bearer(ctx.doctorToken));
    const res = await request(app).get(`/api/v1/patients/${ctx.activePatientId}/documents?tooth=17`).set(bearer(ctx.doctorToken));
    expect(res.body.data.items.map((d: { id: string }) => d.id)).not.toContain(uploaded.body.data.id);
  });

  it('a private document tagged with the tooth is visible only to privileged viewers', async () => {
    const priv = await uploadAs(
      app,
      ctx.doctorToken,
      { patient_id: ctx.activePatientId, category: 'photo', tooth_numbers: [22], is_private: true },
      { buffer: jpeg(), name: 'priv-tooth.jpg' }
    );

    const assistantRes = await request(app).get(`/api/v1/patients/${ctx.activePatientId}/documents?tooth=22`).set(bearer(ctx.assistantToken));
    expect(assistantRes.body.data.items.map((d: { id: string }) => d.id)).not.toContain(priv.body.data.id);

    const doctorRes = await request(app).get(`/api/v1/patients/${ctx.activePatientId}/documents?tooth=22`).set(bearer(ctx.doctorToken));
    expect(doctorRes.body.data.items.map((d: { id: string }) => d.id)).toContain(priv.body.data.id);
  });

  it('SC-006: a 200-document list answers within 2000ms with take=100', async () => {
    const perfPatient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-PERF-200', first_name: 'Perf', last_name: 'Patient', phone: '+966500009999' },
    });
    const rows = Array.from({ length: 200 }, () => ({
      id: randomUUID(),
      branch_id: ctx.branchId,
      patient_id: perfPatient.id,
      uploaded_by: ctx.doctorUserId,
      file_name: 'x.pdf',
      file_path: `${ctx.organizationId}/${perfPatient.id}/2026/perf-${Math.random()}.pdf`,
      file_size: 10,
      mime_type: 'application/pdf',
      category: 'other' as const,
      tooth_numbers: [],
      is_private: false,
    }));
    await prisma.document.createMany({ data: rows });

    const start = Date.now();
    const res = await request(app).get(`/api/v1/patients/${perfPatient.id}/documents?take=100`).set(bearer(ctx.doctorToken));
    const elapsed = Date.now() - start;
    expect(res.status).toBe(200);
    expect(res.body.data.total).toBe(200);
    expect(elapsed).toBeLessThan(2000);
  }, 10000);
});

afterAll(disconnectDb);
