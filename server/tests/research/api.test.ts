import bcrypt from 'bcryptjs';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, loginAs, ADMIN_PASSWORD } from '../setup/auth';
import { seedPerioContext, startExam, saveTooth, type PerioContext } from '../perio/fixtures';

/** 021 US15 (FR-093-095) — surface areas, calibration and change statistics behind `perio_chart:analyze`. */
describe('research analytics API', () => {
  let ctx: PerioContext;
  let secondDoctorId: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedPerioContext(app);
    const secondDoctor = await prisma.user.create({
      data: {
        organization_id: ctx.organizationId,
        branch_id: ctx.branchId,
        email: 'doctor2-perio@test.clinic',
        password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
        first_name: 'Doctor2',
        last_name: 'User',
        is_provider: true,
        user_roles: { create: [{ role_id: ctx.roles.doctor }] },
      },
    });
    secondDoctorId = secondDoctor.id;
  });
  afterAll(disconnectDb);

  const completeExam = async (
    examinerToken: string,
    examinerId: string = ctx.doctorUserId,
    examDate = '2030-01-05',
    patientId = ctx.patientId
  ) => {
    const started = await startExam(app, ctx, patientId, { examiner_id: examinerId }, examinerToken);
    expect(started.status).toBe(201);
    const id = started.body.data.id as string;
    await saveTooth(app, examinerToken, id, 3, { sites: { mb: { probing_depth: 4, gingival_margin: 1, bleeding: true } } });
    await saveTooth(app, examinerToken, id, 19, { sites: { mb: { probing_depth: 3, gingival_margin: 0, bleeding: false } } });
    if (examDate) {
      await request(app).put(`/api/v1/perio-exams/${id}`).set(bearer(examinerToken)).send({ exam_date: examDate });
    }
    const completed = await request(app).post(`/api/v1/perio-exams/${id}/complete`).set(bearer(examinerToken));
    expect(completed.status).toBe(200);
    return id;
  };

  describe('GET /perio-exams/:id/surface-areas', () => {
    it('answers the total/lost/inflamed surfaces for a completed exam', async () => {
      const id = await completeExam(ctx.ownerToken);
      const res = await request(app).get(`/api/v1/perio-exams/${id}/surface-areas`).set(bearer(ctx.ownerToken));
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ exam_id: id });
      expect(res.body.data.total_mm2).toBeGreaterThan(0);
      expect(res.body.data.inflamed_mm2).toBeGreaterThan(0);
      expect(res.body.data.lost_percent).toBeGreaterThanOrEqual(0);
    });

    it('refuses a draft exam', async () => {
      const started = await startExam(app, ctx);
      const res = await request(app).get(`/api/v1/perio-exams/${started.body.data.id}/surface-areas`).set(bearer(ctx.ownerToken));
      expect(res.status).toBe(400);
    });

    it('is refused for an assistant (403)', async () => {
      const id = await completeExam(ctx.ownerToken);
      const res = await request(app).get(`/api/v1/perio-exams/${id}/surface-areas`).set(bearer(ctx.assistantToken));
      expect(res.status).toBe(403);
    });
  });

  describe('GET /perio-analytics/calibration', () => {
    it('refuses two exams by the same examiner (422)', async () => {
      const a = await completeExam(ctx.doctorToken, ctx.doctorUserId, '2030-01-05');
      const b = await completeExam(ctx.doctorToken, ctx.doctorUserId, '2030-01-06');
      const res = await request(app)
        .get(`/api/v1/perio-analytics/calibration?exam_a=${a}&exam_b=${b}`)
        .set(bearer(ctx.ownerToken));
      expect(res.status).toBe(422);
      expect(res.body.message_key ?? res.body.message).toMatch(/calibration_same_examiner|same examiner|Choose two exams/i);
    });

    it('carries a warning when the exams are more than 7 days apart', async () => {
      const a = await completeExam(ctx.doctorToken, ctx.doctorUserId, '2030-01-01');
      const b = await completeExam(ctx.ownerToken, secondDoctorId, '2030-02-01');
      const res = await request(app)
        .get(`/api/v1/perio-analytics/calibration?exam_a=${a}&exam_b=${b}`)
        .set(bearer(ctx.ownerToken));
      expect(res.status).toBe(200);
      expect(res.body.data.warning).toBe('perio.calibration_exams_far_apart');
      expect(res.body.data.measures.probing_depth).toBeDefined();
    });

    it('requires both exams to belong to the same patient', async () => {
      const a = await completeExam(ctx.doctorToken, ctx.doctorUserId, '2030-01-01', ctx.patientId);
      const b = await completeExam(ctx.ownerToken, secondDoctorId, '2030-01-02', ctx.otherPatientId);
      const res = await request(app)
        .get(`/api/v1/perio-analytics/calibration?exam_a=${a}&exam_b=${b}`)
        .set(bearer(ctx.ownerToken));
      expect(res.status).toBe(400);
    });

    it('is refused for an assistant (403)', async () => {
      const a = await completeExam(ctx.doctorToken, ctx.doctorUserId, '2030-01-01');
      const b = await completeExam(ctx.ownerToken, secondDoctorId, '2030-01-02');
      const res = await request(app)
        .get(`/api/v1/perio-analytics/calibration?exam_a=${a}&exam_b=${b}`)
        .set(bearer(ctx.assistantToken));
      expect(res.status).toBe(403);
    });
  });

  describe('GET /perio-analytics/change', () => {
    it('returns depth-vs-bleeding correlation and a chi-square association', async () => {
      const a = await completeExam(ctx.ownerToken, undefined, '2030-01-01');
      const b = await completeExam(ctx.ownerToken, undefined, '2030-02-01');
      const res = await request(app)
        .get(`/api/v1/perio-analytics/change?exam_a=${a}&exam_b=${b}`)
        .set(bearer(ctx.ownerToken));
      expect(res.status).toBe(200);
      expect(res.body.data.bleeding_association.table).toEqual(expect.objectContaining({ a: expect.any(Number) }));
      expect(res.body.data.bleeding_association.p).toBeGreaterThanOrEqual(0);
    });

    it('is refused for an assistant (403)', async () => {
      const a = await completeExam(ctx.ownerToken, undefined, '2030-01-01');
      const b = await completeExam(ctx.ownerToken, undefined, '2030-02-01');
      const res = await request(app)
        .get(`/api/v1/perio-analytics/change?exam_a=${a}&exam_b=${b}`)
        .set(bearer(ctx.assistantToken));
      expect(res.status).toBe(403);
    });
  });
});
