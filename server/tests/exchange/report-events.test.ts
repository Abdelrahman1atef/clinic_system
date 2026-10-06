import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb, prisma } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, bearer, SeededContext } from '../setup/auth';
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
