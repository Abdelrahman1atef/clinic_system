import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { saveTooth, seedPerioContext, startExam, type PerioContext } from '../perio/fixtures';

/**
 * T107 [US11] — MVP v1.16 §10 rules P19-P20 (021 FR-071-078, research R22): GET/PUT /perio-exams/:id/assessment.
 */
describe('GET/PUT /perio-exams/:id/assessment (FR-071-078)', () => {
  let ctx: PerioContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedPerioContext(app);
    await startAudit();
  });
  afterAll(disconnectDb);

  const complete = (id: string) => request(app).post(`/api/v1/perio-exams/${id}/complete`).set(bearer(ctx.doctorToken));
  const reopen = (id: string) => request(app).post(`/api/v1/perio-exams/${id}/reopen`).set(bearer(ctx.ownerToken));
  const getAssessment = (id: string) => request(app).get(`/api/v1/perio-exams/${id}/assessment`).set(bearer(ctx.doctorToken));
  const putAssessment = (id: string, body: Record<string, unknown>) =>
    request(app).put(`/api/v1/perio-exams/${id}/assessment`).set(bearer(ctx.doctorToken)).send(body);

  let patientSeq = 0;

  /**
   * Six healthy teeth (>= the minimum measured) plus two non-adjacent teeth with 2mm interdental CAL -> periodontitis.
   * A fresh patient each time: completion prefills risk factors from the patient's previous assessment (FR-072),
   * which would otherwise leak smoking/diabetes between these independent test cases.
   */
  const seedPeriodontitisExam = async () => {
    patientSeq += 1;
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-PERIO-ASSESS-${patientSeq}`, first_name: 'Assess', last_name: `${patientSeq}`, phone: `+96650000${3000 + patientSeq}` },
    });
    const id = (await startExam(app, ctx, patient.id)).body.data.id as string;
    for (const tooth of [1, 2, 3, 5, 6, 7]) {
      await saveTooth(app, ctx.doctorToken, id, tooth, { sites: { mb: { probing_depth: 1, gingival_margin: 0 } } });
    }
    await saveTooth(app, ctx.doctorToken, id, 4, { sites: { mb: { probing_depth: 2, gingival_margin: 0 } } });
    await saveTooth(app, ctx.doctorToken, id, 20, { sites: { mb: { probing_depth: 2, gingival_margin: 0 } } });
    return id;
  };

  it('creates a suggested assessment in the same transaction as completion', async () => {
    const id = await seedPeriodontitisExam();
    await complete(id);
    const res = await getAssessment(id);
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('suggested');
    expect(res.body.data.suggested.diagnosis).toBe('periodontitis');
    expect(res.body.data.diagnosis).toBeNull();
  });

  it('409s on a draft exam (not yet completed)', async () => {
    const id = (await startExam(app, ctx)).body.data.id as string;
    const res = await putAssessment(id, { teeth_lost_perio: 0 });
    expect(res.status).toBe(409);
  });

  it('recomputes `suggested` on PUT when a risk factor changes', async () => {
    const id = await seedPeriodontitisExam();
    await complete(id);
    const before = (await getAssessment(id)).body.data.suggested.grade;

    const res = await putAssessment(id, { smoking: 'ten_or_more' });
    expect(res.status).toBe(200);
    expect(res.body.data.suggested.grade).toBe('grade_c');
    expect(res.body.data.suggested.grade).not.toBe(before === 'grade_c' ? null : before);
  });

  it('refuses to confirm an incomplete assessment (too few measured teeth)', async () => {
    patientSeq += 1;
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-PERIO-ASSESS-${patientSeq}`, first_name: 'Assess', last_name: `${patientSeq}`, phone: `+96650000${3000 + patientSeq}` },
    });
    const id = (await startExam(app, ctx, patient.id)).body.data.id as string;
    await saveTooth(app, ctx.doctorToken, id, 8, { sites: { mb: { probing_depth: 1, gingival_margin: 0 } } });
    await complete(id);
    const res = await putAssessment(id, { confirm: true });
    expect(res.status).toBe(422);
    expect(res.body.message).toBe(msg('perio.assessment_incomplete'));
  });

  it('requires a reason to override a suggested value, then confirms with it', async () => {
    const id = await seedPeriodontitisExam();
    await complete(id);

    const noReason = await putAssessment(id, { confirm: true, grade: 'grade_c' });
    expect(noReason.status).toBe(422);
    expect(noReason.body.message).toBe(msg('perio.override_reason_required'));
    expect(noReason.body.error[0].field).toBe('grade');

    const withReason = await putAssessment(id, {
      confirm: true,
      grade: 'grade_c',
      override_reasons: { grade: 'Patient is a heavy smoker, not captured elsewhere' },
      recall_interval_months: 6,
    });
    expect(withReason.status).toBe(200);
    expect(withReason.body.data.status).toBe('confirmed');
    expect(withReason.body.data.grade).toBe('grade_c');
    expect(withReason.body.data.override_reasons.grade).toContain('smoker');
    expect(withReason.body.data.confirmed_at).not.toBeNull();
    expect(withReason.body.data.next_recall_date).not.toBeNull();
  });

  it('reopening the exam returns the assessment to suggested, keeping the confirmed values', async () => {
    const id = await seedPeriodontitisExam();
    await complete(id);
    await putAssessment(id, { confirm: true, recall_interval_months: 9 });
    expect((await getAssessment(id)).body.data.status).toBe('confirmed');

    await reopen(id);
    const afterReopen = await getAssessment(id);
    expect(afterReopen.body.data.status).toBe('suggested');
    expect(afterReopen.body.data.diagnosis).toBe('periodontitis'); // confirmed values kept

    await complete(id);
    const afterRecomplete = await getAssessment(id);
    expect(afterRecomplete.body.data.status).toBe('suggested');
    expect(afterRecomplete.body.data.suggested.diagnosis).toBe('periodontitis');
  });

  it('stores next_recall_date as exam date + the chosen interval', async () => {
    const id = await seedPeriodontitisExam();
    const examRes = await complete(id);
    const examDate = examRes.body.data.exam_date as string;
    await putAssessment(id, { confirm: true });
    const res = await getAssessment(id);
    const expected = new Date(examDate);
    expected.setUTCMonth(expected.getUTCMonth() + (res.body.data.recall_interval_months ?? 0));
    if (res.body.data.recall_interval_months != null) {
      expect(res.body.data.next_recall_date).toBe(expected.toISOString().slice(0, 10));
    }
  });

  it('audits the update', async () => {
    const id = await seedPeriodontitisExam();
    await complete(id);
    await putAssessment(id, { confirm: true });
    // Wait for the assessment's own entry: the completion's update can land first, and a busy queue may need a moment more.
    const entry = await waitForAudit({ entity_type: 'perio_exam', entity_id: id, action: 'update', description: { contains: 'perio_assessment' } }, 15000);
    expect(entry).not.toBeNull();
  });
});
