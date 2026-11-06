import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { startAudit, waitForAudit } from '../setup/audit';
import { bearer, createUserWithRoles, loginAs, seedOrgBranchAdmin, type SeededContext } from '../setup/auth';

/**
 * 021 US14 (clinical_exchange) T131 — FR-088–FR-092, §20: export permission matrix.
 *   - `GET /patients/:id/clinical-export` identified (anonymise=false) is Owner/Admin only.
 *   - A doctor may only export anonymised data, and only for their own patients (403 for another doctor's
 *     patient, 403 if they ask for anonymise=false).
 *   - `POST /clinical-exports/cohort` is Owner/Admin only and is always anonymised, even if the caller asks
 *     otherwise.
 *   - CSV responses carry a UTF-8 BOM; the perio QR export is digits only; every export is audited with
 *     `{ format, parts, anonymised }`.
 *
 * The implementation (routes, controller, service) does not exist yet (T134) — this suite is written first and
 * is expected to fail (404/500) until then.
 */
describe('clinical-exchange export permissions (FR-088-092)', () => {
  let ctx: SeededContext;
  let ownerToken: string;
  let doctorToken: string;
  let otherDoctorToken: string;
  let assistantToken: string;
  let ownPatientId: string;
  let otherDoctorPatientId: string;
  let perioExamId: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    ownerToken = await loginAs(app);
    const doctor = await createUserWithRoles(app, ctx, ['doctor'], 'doctor-exchange@test.clinic');
    const otherDoctor = await createUserWithRoles(app, ctx, ['doctor'], 'doctor2-exchange@test.clinic');
    const assistant = await createUserWithRoles(app, ctx, ['assistant'], 'assistant-exchange@test.clinic');
    doctorToken = doctor.token;
    otherDoctorToken = otherDoctor.token;
    assistantToken = assistant.token;

    const own = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-EXC-1', first_name: 'Own', last_name: 'Patient', phone: '+966500009001' },
    });
    const notMine = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-EXC-2', first_name: 'Other', last_name: 'Patient', phone: '+966500009002' },
    });
    ownPatientId = own.id;
    otherDoctorPatientId = notMine.id;

    // `doctorId` is the provider of an encounter for `ownPatientId` only — the "own" patient marker (encounter.service.ts Scope).
    await prisma.encounter.create({
      data: {
        branch_id: ctx.branchId, patient_id: own.id, provider_id: doctor.userId, created_by: doctor.userId,
        encounter_number: 'ENC-EXC-1', encounter_date: new Date(), start_time: new Date(), status: 'completed',
      },
    });
    await prisma.encounter.create({
      data: {
        branch_id: ctx.branchId, patient_id: notMine.id, provider_id: otherDoctor.userId, created_by: otherDoctor.userId,
        encounter_number: 'ENC-EXC-2', encounter_date: new Date(), start_time: new Date(), status: 'completed',
      },
    });

    const exam = await prisma.perioExam.create({
      data: { branch_id: ctx.branchId, patient_id: own.id, examiner_id: doctor.userId, exam_date: new Date(), status: 'completed', was_completed: true },
    });
    perioExamId = exam.id;

    await startAudit();
  });
  afterAll(disconnectDb);

  const exportUrl = (patientId: string, query: string) => `/api/v1/patients/${patientId}/clinical-export?${query}`;

  describe('GET /patients/:id/clinical-export', () => {
    it('lets Owner export identified data (anonymise=false)', async () => {
      const res = await request(app).get(exportUrl(ownPatientId, 'format=json&parts=chart&anonymise=false')).set(bearer(ownerToken));
      expect(res.status).toBe(200);
    });

    it('refuses a doctor an identified export (403) even for their own patient', async () => {
      const res = await request(app).get(exportUrl(ownPatientId, 'format=json&parts=chart&anonymise=false')).set(bearer(doctorToken));
      expect(res.status).toBe(403);
    });

    it('lets a doctor export anonymised data for their own patient', async () => {
      const res = await request(app).get(exportUrl(ownPatientId, 'format=json&parts=chart&anonymise=true')).set(bearer(doctorToken));
      expect(res.status).toBe(200);
    });

    it('refuses a doctor an anonymised export of a patient that is not theirs (403)', async () => {
      const res = await request(app).get(exportUrl(otherDoctorPatientId, 'format=json&parts=chart&anonymise=true')).set(bearer(doctorToken));
      expect(res.status).toBe(403);
    });

    it('refuses an assistant any export (403)', async () => {
      const res = await request(app).get(exportUrl(ownPatientId, 'format=json&parts=chart')).set(bearer(assistantToken));
      expect(res.status).toBe(403);
    });

    it('returns CSV with a UTF-8 BOM', async () => {
      const res = await request(app).get(exportUrl(ownPatientId, 'format=csv&parts=chart&anonymise=false')).set(bearer(ownerToken));
      expect(res.status).toBe(200);
      // v1.63.16: served as text/csv, so the client reads it as UTF-8 text and the BOM is the one character U+FEFF (EF BB BF on the wire).
      expect(res.headers['content-type']).toMatch(/^text\/csv; charset=utf-8/i);
      expect(res.text.charCodeAt(0)).toBe(0xfeff);
    });

    it('records an audit entry with format/parts/anonymised', async () => {
      // Earlier tests export the same patient (csv, anonymised); their queued entries may land after this request, so the
      // lookup is narrowed to this request's format and time rather than taking whichever export entry is newest.
      const since = new Date();
      await request(app).get(exportUrl(ownPatientId, 'format=fhir&parts=chart,perio&anonymise=false')).set(bearer(ownerToken));
      const entry = await waitForAudit({
        action: 'export', entity_type: 'patient', entity_id: ownPatientId, created_at: { gte: since }, changes: { path: ['format'], equals: 'fhir' },
      });
      expect(entry.changes).toMatchObject({ format: 'fhir', parts: ['chart', 'perio'], anonymised: false });
    });
  });

  describe('GET /perio-exams/:id/export', () => {
    it('returns a digits-only QR payload, always anonymised', async () => {
      const res = await request(app).get(`/api/v1/perio-exams/${perioExamId}/export?format=qr`).set(bearer(doctorToken));
      expect(res.status).toBe(200);
      expect(res.body.data.payload).toMatch(/^\d+$/);
    });

    it('refuses an assistant (403)', async () => {
      const res = await request(app).get(`/api/v1/perio-exams/${perioExamId}/export?format=qr`).set(bearer(assistantToken));
      expect(res.status).toBe(403);
    });
  });

  describe('POST /clinical-exports/cohort', () => {
    const body = { kind: 'perio', from: '2020-01-01', to: '2030-01-01', format: 'csv' };

    it('is Owner/Admin only — refuses a doctor (403)', async () => {
      const res = await request(app).post('/api/v1/clinical-exports/cohort').set(bearer(doctorToken)).send(body);
      expect(res.status).toBe(403);
    });

    it('lets Owner run a cohort export', async () => {
      const res = await request(app).post('/api/v1/clinical-exports/cohort').set(bearer(ownerToken)).send(body);
      expect(res.status).toBe(200);
    });

    it('is always anonymised, even if the caller asks for anonymise=false', async () => {
      const res = await request(app).post('/api/v1/clinical-exports/cohort').set(bearer(ownerToken)).send({ ...body, anonymise: false });
      expect(res.status).toBe(200);
      const buf = res.body instanceof Buffer ? res.body : Buffer.from(res.text, 'binary');
      const text = buf.toString('utf8');
      expect(text).not.toContain('Own');
      expect(text).not.toContain('P-EXC-1');
    });

    it('records an audit entry with the patient count', async () => {
      await request(app).post('/api/v1/clinical-exports/cohort').set(bearer(ownerToken)).send(body);
      const entry = await waitForAudit({ action: 'export', entity_type: 'cohort' });
      expect(entry.changes).toMatchObject({ anonymised: true });
      expect(typeof (entry.changes as any).patient_count).toBe('number');
    });
  });
});
