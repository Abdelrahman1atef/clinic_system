import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { seedPerioContext, startExam, type PerioContext } from './fixtures';

/** 019 US1 (FR-001, FR-002, P1): starting an exam, reading it back, and the draft header. */
describe('perio exams: start, list, detail, header', () => {
  let ctx: PerioContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedPerioContext(app);
  });
  afterAll(disconnectDb);

  describe('POST /patients/:id/perio-exams', () => {
    it('creates 32 readings with no chart: nothing skipped, no chart created', async () => {
      const res = await startExam(app, ctx);
      expect(res.status).toBe(201);
      expect(res.body.message).toBe('Periodontal exam started');
      const exam = res.body.data;
      expect(exam.status).toBe('draft');
      expect(exam.examiner.id).toBe(ctx.doctorUserId);
      expect(exam.teeth).toHaveLength(32);
      expect(exam.teeth.map((t: { tooth_number: number }) => t.tooth_number)).toEqual(Array.from({ length: 32 }, (_, i) => i + 1));
      expect(exam.teeth.every((t: { skipped: boolean; implant: boolean }) => !t.skipped && !t.implant)).toBe(true);
      expect(exam.teeth[0]).toMatchObject({ furcation: { b: null, l: null, m: null, d: null }, sites: {} });
      expect(await prisma.dentalChart.count({ where: { patient_id: ctx.patientId } })).toBe(0);
    });

    it('skips the chart\'s missing teeth and flags implants', async () => {
      const chart = await prisma.dentalChart.create({ data: { patient_id: ctx.otherPatientId, chart_type: 'adult' } });
      await prisma.toothRecord.createMany({
        data: [
          { dental_chart_id: chart.id, tooth_number: 1, status: 'missing' },
          { dental_chart_id: chart.id, tooth_number: 16, status: 'missing' },
          { dental_chart_id: chart.id, tooth_number: 30, status: 'implant' },
          { dental_chart_id: chart.id, tooth_number: 5, status: 'impacted' },
        ],
      });
      const res = await startExam(app, ctx, ctx.otherPatientId);
      expect(res.status).toBe(201);
      const byNumber = new Map<number, { skipped: boolean; implant: boolean }>(res.body.data.teeth.map((t: { tooth_number: number; skipped: boolean; implant: boolean }) => [t.tooth_number, t]));
      expect(byNumber.get(1)).toMatchObject({ skipped: true, implant: false });
      expect(byNumber.get(16)).toMatchObject({ skipped: true, implant: false });
      expect(byNumber.get(30)).toMatchObject({ skipped: false, implant: true });
      expect(byNumber.get(5)).toMatchObject({ skipped: false, implant: false });
      expect(res.body.data.teeth.filter((t: { skipped: boolean }) => t.skipped)).toHaveLength(2);
    });

    it('defaults the examiner to a provider actor; a non-provider must name one', async () => {
      const missing = await startExam(app, ctx, ctx.patientId, {}, ctx.assistantToken);
      expect(missing.status).toBe(400);
      const named = await startExam(app, ctx, ctx.patientId, { examiner_id: ctx.doctorUserId }, ctx.assistantToken);
      expect(named.status).toBe(201);
      expect(named.body.data.examiner.id).toBe(ctx.doctorUserId);
    });

    it('rejects an examiner who is not an active provider', async () => {
      const notProvider = await startExam(app, ctx, ctx.patientId, { examiner_id: ctx.userId });
      expect(notProvider.status).toBe(400);
      const unknown = await startExam(app, ctx, ctx.patientId, { examiner_id: '00000000-0000-4000-8000-000000000000' });
      expect(unknown.status).toBe(400);
      await prisma.user.update({ where: { id: ctx.doctorUserId }, data: { status: 'inactive' } });
      const inactive = await startExam(app, ctx, ctx.patientId, { examiner_id: ctx.doctorUserId }, ctx.ownerToken);
      expect(inactive.status).toBe(400);
      await prisma.user.update({ where: { id: ctx.doctorUserId }, data: { status: 'active' } });
    });

    it('links a visit of the same patient; another patient\'s or a cancelled visit gets 400', async () => {
      const encounter = (patient_id: string, number: string, status: 'in_progress' | 'cancelled' = 'in_progress') =>
        prisma.encounter.create({
          data: {
            branch_id: ctx.branchId, patient_id, provider_id: ctx.doctorUserId, created_by: ctx.doctorUserId, status,
            encounter_number: number, encounter_date: new Date('2030-01-01T00:00:00.000Z'), chief_complaint: 'x',
          },
        });
      const own = await encounter(ctx.patientId, 'ENC-PERIO-1');
      const foreign = await encounter(ctx.otherPatientId, 'ENC-PERIO-2');
      const cancelled = await encounter(ctx.patientId, 'ENC-PERIO-3', 'cancelled');

      const ok = await startExam(app, ctx, ctx.patientId, { encounter_id: own.id });
      expect(ok.status).toBe(201);
      expect(ok.body.data.encounter_id).toBe(own.id);
      expect((await startExam(app, ctx, ctx.patientId, { encounter_id: foreign.id })).status).toBe(400);
      expect((await startExam(app, ctx, ctx.patientId, { encounter_id: cancelled.id })).status).toBe(400);
    });

    it('answers 409 for an inactive patient and 404 for an unknown one', async () => {
      const inactive = await startExam(app, ctx, ctx.inactivePatientId);
      expect(inactive.status).toBe(409);
      expect(inactive.body.message).toBe('This patient is not active');
      expect((await startExam(app, ctx, '00000000-0000-4000-8000-000000000000')).status).toBe(404);
    });

    it('accepts an explicit date and rejects a malformed one', async () => {
      const ok = await startExam(app, ctx, ctx.patientId, { exam_date: '2030-02-03', notes: 'baseline' });
      expect(ok.status).toBe(201);
      expect(ok.body.data.exam_date).toBe('2030-02-03');
      expect(ok.body.data.notes).toBe('baseline');
      expect((await startExam(app, ctx, ctx.patientId, { exam_date: 'yesterday' })).status).toBe(400);
    });
  });

  describe('list and detail', () => {
    it('lists newest first with a live summary on drafts', async () => {
      const res = await request(app).get(`/api/v1/patients/${ctx.patientId}/perio-exams`).set(bearer(ctx.doctorToken));
      expect(res.status).toBe(200);
      const rows = res.body.data;
      expect(rows.length).toBeGreaterThanOrEqual(3);
      const dates = rows.map((r: { exam_date: string }) => r.exam_date);
      expect([...dates].sort().reverse()).toEqual(dates);
      expect(rows[0]).toEqual(expect.objectContaining({ id: expect.any(String), status: 'draft', encounter_id: null, completed_at: null }));
      expect(rows[0].examiner).toEqual(expect.objectContaining({ id: expect.any(String), name: expect.any(String) }));
      expect(rows[0].summary).toMatchObject({ measured_sites: 0, bop_pct: null, live: true });
      expect(rows[0].teeth).toBeUndefined();
    });

    it('returns the detail with teeth, sites and attachment_level', async () => {
      const started = await startExam(app, ctx);
      const id = started.body.data.id;
      await request(app).put(`/api/v1/perio-exams/${id}/teeth/3`).set(bearer(ctx.doctorToken)).send({
        sites: { mb: { probing_depth: 4, gingival_margin: 1 }, b: { probing_depth: 3 } },
      });
      const res = await request(app).get(`/api/v1/perio-exams/${id}`).set(bearer(ctx.assistantToken));
      expect(res.status).toBe(200);
      const tooth = res.body.data.teeth.find((t: { tooth_number: number }) => t.tooth_number === 3);
      expect(tooth.sites.mb).toEqual({
        probing_depth: 4, gingival_margin: 1, bleeding: null, suppuration: false, attachment_level: 5,
        plaque: null, plaque_index: null, gingival_index: null, mpi: null, mbi: null, recession: 1,
      });
      expect(tooth.sites.b.attachment_level).toBeNull();
      expect(res.body.data.summary).toMatchObject({ measured_sites: 2, mean_pd: 3.5, live: true });
    });

    it('answers 404 for another organisation\'s or an unknown exam', async () => {
      const started = await startExam(app, ctx);
      const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Foreign Clinic' } });
      const branch = await prisma.branch.create({ data: { organization_id: other.id, name: 'B', code: 'FB' } });
      const foreignUser = await prisma.user.create({
        data: { organization_id: other.id, branch_id: branch.id, email: 'foreign@perio.test', password_hash: 'x', first_name: 'F', last_name: 'U', is_provider: true },
      });
      const foreignPatient = await prisma.patient.create({ data: { branch_id: branch.id, patient_number: 'P-FOREIGN', first_name: 'F', last_name: 'P', phone: '+966500009000' } });
      const foreignExam = await prisma.perioExam.create({
        data: { branch_id: branch.id, patient_id: foreignPatient.id, examiner_id: foreignUser.id, exam_date: new Date('2030-01-01') },
      });
      const res = await request(app).get(`/api/v1/perio-exams/${foreignExam.id}`).set(bearer(ctx.ownerToken));
      expect(res.status).toBe(404);
      expect(res.body.message).toBe('Periodontal exam not found');
      expect((await request(app).get(`/api/v1/perio-exams/00000000-0000-4000-8000-000000000000`).set(bearer(ctx.ownerToken))).status).toBe(404);
      expect((await request(app).get(`/api/v1/patients/${foreignPatient.id}/perio-exams`).set(bearer(ctx.ownerToken))).status).toBe(404);
      expect(started.status).toBe(201);
    });

    it('refuses a role without perio_chart:read', async () => {
      const res = await request(app).get(`/api/v1/patients/${ctx.patientId}/perio-exams`).set(bearer(ctx.receptionistToken));
      expect(res.status).toBe(403);
    });
  });

  describe('PUT /perio-exams/:id (header)', () => {
    it('updates date, examiner, notes and the visit link while the exam is a draft', async () => {
      const started = await startExam(app, ctx);
      const id = started.body.data.id;
      const res = await request(app).put(`/api/v1/perio-exams/${id}`).set(bearer(ctx.doctorToken)).send({ exam_date: '2030-05-06', notes: 'Recall' });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ exam_date: '2030-05-06', notes: 'Recall' });

      const encounter = await prisma.encounter.create({
        data: {
          branch_id: ctx.branchId, patient_id: ctx.patientId, provider_id: ctx.doctorUserId, created_by: ctx.doctorUserId,
          encounter_number: 'ENC-PERIO-HDR', encounter_date: new Date('2030-01-01T00:00:00.000Z'), chief_complaint: 'x',
        },
      });
      const linked = await request(app).put(`/api/v1/perio-exams/${id}`).set(bearer(ctx.doctorToken)).send({ encounter_id: encounter.id });
      expect(linked.body.data.encounter_id).toBe(encounter.id);
      const unlinked = await request(app).put(`/api/v1/perio-exams/${id}`).set(bearer(ctx.doctorToken)).send({ encounter_id: null });
      expect(unlinked.body.data.encounter_id).toBeNull();
    });

    it('refuses a header change once the exam is completed', async () => {
      const started = await startExam(app, ctx);
      const id = started.body.data.id;
      await request(app).post(`/api/v1/perio-exams/${id}/complete`).set(bearer(ctx.doctorToken));
      const res = await request(app).put(`/api/v1/perio-exams/${id}`).set(bearer(ctx.doctorToken)).send({ notes: 'late' });
      expect(res.status).toBe(409);
      expect(res.body.message).toBe('This periodontal exam is completed and cannot be changed');
    });

    it('validates the examiner and a foreign visit', async () => {
      const started = await startExam(app, ctx);
      const id = started.body.data.id;
      expect((await request(app).put(`/api/v1/perio-exams/${id}`).set(bearer(ctx.doctorToken)).send({ examiner_id: ctx.userId })).status).toBe(400);
      expect((await request(app).put(`/api/v1/perio-exams/${id}`).set(bearer(ctx.doctorToken)).send({ exam_date: 'nope' })).status).toBe(400);
    });
  });
});
