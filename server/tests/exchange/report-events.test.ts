import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb, prisma } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, bearer, loginAs, SeededContext } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { jpeg, pdf, uploadAs } from '../documents/fixtures';

/** contracts/endpoints.md `POST /report-events` (021 US13, MVP §16 r15). */
describe('POST /report-events', () => {
  let ctx: SeededContext;
  let doctorToken: string;
  let receptionistToken: string;
  let patientId: string;
  let encounterId: string;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    const doctor = await createUserWithRoles(app, ctx, ['doctor']);
    doctorToken = doctor.token;
    const receptionist = await createUserWithRoles(app, ctx, ['receptionist']);
    receptionistToken = receptionist.token;

    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-RPT-1', first_name: 'Report', last_name: 'Patient', phone: '+966500002001' },
    });
    patientId = patient.id;
    const encounter = await prisma.encounter.create({
      data: {
        branch_id: ctx.branchId,
        patient_id: patientId,
        provider_id: ctx.userId,
        created_by: ctx.userId,
        encounter_number: 'E-RPT-1',
        encounter_date: new Date(),
        start_time: new Date(),
        status: 'in_progress',
        visit_category: 'new_consultation',
      },
    });
    encounterId = encounter.id;
  });

  it('204s and records audit `print` when the caller may read the subject (dental_chart:read, kind chart)', async () => {
    const res = await request(app)
      .post('/api/v1/report-events')
      .set(bearer(doctorToken))
      .send({ kind: 'chart', patient_id: patientId, format: 'pdf' });
    expect(res.status).toBe(204);
    expect(res.body).toEqual({});
    await waitForAudit({ action: 'print', entity_type: 'report_event', entity_id: patientId });
  });

  it('204s for kind visit (encounters:read) carrying the subject_id', async () => {
    const res = await request(app)
      .post('/api/v1/report-events')
      .set(bearer(doctorToken))
      .send({ kind: 'visit', patient_id: patientId, subject_id: encounterId, format: 'pdf' });
    expect(res.status).toBe(204);
    await waitForAudit({ action: 'print', entity_type: 'report_event', entity_id: encounterId });
  });

  it('403s when the caller lacks the subject read grant (receptionist, kind chart → dental_chart:read)', async () => {
    const res = await request(app)
      .post('/api/v1/report-events')
      .set(bearer(receptionistToken))
      .send({ kind: 'chart', patient_id: patientId, format: 'pdf' });
    expect(res.status).toBe(403);
    expect(res.body.message).toBe(msg('errors.forbidden'));
  });

  it('403s when the caller lacks perio_chart:read (kind perio_exam)', async () => {
    const res = await request(app)
      .post('/api/v1/report-events')
      .set(bearer(receptionistToken))
      .send({ kind: 'perio_exam', patient_id: patientId, format: 'pdf' });
    expect(res.status).toBe(403);
  });

  it('400s on an unknown kind', async () => {
    const res = await request(app)
      .post('/api/v1/report-events')
      .set(bearer(doctorToken))
      .send({ kind: 'bogus', patient_id: patientId, format: 'pdf' });
    expect(res.status).toBe(400);
  });

  it('404s on an unknown patient', async () => {
    const res = await request(app)
      .post('/api/v1/report-events')
      .set(bearer(doctorToken))
      .send({ kind: 'chart', patient_id: '11111111-1111-4111-8111-111111111111', format: 'pdf' });
    expect(res.status).toBe(404);
  });

  /**
   * 025 US7 (FR-036, FR-037; MVP v1.20 §15 rule 15; contracts/endpoints.md `POST /report-events` — extended): printing a
   * report tab records a `print` entry for the organisation's report (no patient); Reports Read with the tab rule of the
   * caller's scope (the accountant the money tabs, the doctor no outstanding list).
   */
  describe('kind business_report', () => {
    let accountantToken: string;
    let assistantToken: string;
    const post = (token: string, body: Record<string, unknown>) => request(app).post('/api/v1/report-events').set(bearer(token)).send(body);

    beforeAll(async () => {
      accountantToken = (await createUserWithRoles(app, ctx, ['accountant'])).token;
      assistantToken = (await createUserWithRoles(app, ctx, ['assistant'])).token;
    });

    it('204s without a patient and records one print entry for the organisation\'s report with its period', async () => {
      const description = 'print revenue report (pdf) 2026-10-01..2026-10-08';
      const before = await prisma.auditLog.count({ where: { description } });
      const res = await post(accountantToken, { kind: 'business_report', report: 'revenue', format: 'pdf', from: '2026-10-01', to: '2026-10-08' });
      expect(res.status).toBe(204);
      const entry = await waitForAudit({ action: 'print', entity_type: 'report', description });
      expect(entry).toMatchObject({ organization_id: ctx.organizationId, entity_id: ctx.organizationId });
      await new Promise((r) => setTimeout(r, 300));
      expect(await prisma.auditLog.count({ where: { description } })).toBe(before + 1);
    });

    it('records a tab without a period (the outstanding list as it stands) by its name', async () => {
      expect((await post(await loginAs(app), { kind: 'business_report', report: 'outstanding', format: 'pdf' })).status).toBe(204);
      await waitForAudit({ action: 'print', entity_type: 'report', description: 'print outstanding report (pdf)' });
    });

    it('requires the report (422) and a valid one, and dates as YYYY-MM-DD', async () => {
      const missing = await post(accountantToken, { kind: 'business_report', format: 'pdf' });
      expect(missing.status).toBe(422);
      expect(missing.body.error).toEqual([expect.objectContaining({ field: 'report' })]);
      expect((await post(accountantToken, { kind: 'business_report', report: 'cash', format: 'pdf' })).status).toBe(422);
      expect((await post(accountantToken, { kind: 'business_report', report: 'revenue', format: 'pdf', from: '01/10/2026' })).status).toBe(422);
      expect((await post(accountantToken, { kind: 'business_report', report: 'revenue', format: 'png' })).status).toBe(422);
    });

    it('keeps patient_id required for every other kind (400)', async () => {
      expect((await post(doctorToken, { kind: 'chart', format: 'pdf' })).status).toBe(400);
    });

    it('applies the tab rule of the caller\'s Reports Read scope (403)', async () => {
      // The accountant (financial): revenue and outstanding only.
      expect((await post(accountantToken, { kind: 'business_report', report: 'outstanding', format: 'pdf' })).status).toBe(204);
      expect((await post(accountantToken, { kind: 'business_report', report: 'appointments', format: 'pdf', from: '2026-10-01', to: '2026-10-08' })).status).toBe(403);
      expect((await post(accountantToken, { kind: 'business_report', report: 'patients', format: 'pdf' })).status).toBe(403);
      // The doctor (summary): no outstanding list.
      expect((await post(doctorToken, { kind: 'business_report', report: 'appointments', format: 'pdf' })).status).toBe(204);
      expect((await post(doctorToken, { kind: 'business_report', report: 'outstanding', format: 'pdf' })).status).toBe(403);
      // No Reports Read at all.
      expect((await post(assistantToken, { kind: 'business_report', report: 'revenue', format: 'pdf' })).status).toBe(403);
      expect((await post(receptionistToken, { kind: 'business_report', report: 'revenue', format: 'pdf' })).status).toBe(403);
    });
  });

  /** Documents accept category `report` as a PDF only, never with tooth numbers (021 US13). */
  describe('documents: category report is PDF-only, no tooth numbers', () => {
    it('accepts a PDF under category report', async () => {
      const res = await uploadAs(app, doctorToken, { patient_id: patientId, category: 'report' }, { buffer: pdf(), name: 'report.pdf' });
      expect(res.status).toBe(201);
      expect(res.body.data.category).toBe('report');
    });

    it('refuses a non-PDF under category report', async () => {
      const res = await uploadAs(app, doctorToken, { patient_id: patientId, category: 'report' }, { buffer: jpeg(), name: 'report.jpg' });
      expect(res.status).toBe(400);
      expect(res.body.error).toEqual([{ field: 'file', message: msg('errors.document_report_pdf_only') }]);
    });

    it('refuses tooth numbers on category report', async () => {
      const res = await uploadAs(
        app,
        doctorToken,
        { patient_id: patientId, category: 'report', tooth_numbers: [11] },
        { buffer: pdf(), name: 'report2.pdf' }
      );
      expect(res.status).toBe(400);
    });
  });

  afterAll(disconnectDb);
});
