import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { buildAlerts } from '../../src/modules/user/user.alerts';
import { parseDate } from '../../src/shared/time';
import { dayFromToday, rowsOf, seedIntakeContext, today, type IntakeContext } from '../follow-ups/fixtures';

/**
 * T111 [US11] — MVP v1.16 §10 rule P20, FR-076: a confirmed assessment's recall date appears in 020's follow-up
 * list (`registerFollowUpSource`, kind `recall`) and in the bell as a `recall_due` alert, both dropped once a
 * later exam of the same patient has been completed.
 */
describe('021 US11 recall rows (follow-up list + recall_due alert)', () => {
  let ctx: IntakeContext;
  let examSeq = 0;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedIntakeContext(app);
  });
  afterAll(disconnectDb);

  const confirmedAssessment = async (opts: { patientId: string; nextRecallDate: string | null; examDate?: string; completedExamDate?: string }) => {
    examSeq += 1;
    const exam = await prisma.perioExam.create({
      data: {
        branch_id: ctx.branchId, patient_id: opts.patientId, examiner_id: ctx.doctorId,
        exam_date: parseDate(opts.examDate ?? dayFromToday(-30)),
        status: 'completed', was_completed: true,
        completed_at: parseDate(opts.completedExamDate ?? opts.examDate ?? dayFromToday(-30)),
        completed_by: ctx.doctorId,
      },
    });
    await prisma.perioAssessment.create({
      data: {
        perio_exam_id: exam.id, patient_id: opts.patientId, branch_id: ctx.branchId,
        status: 'confirmed', suggested: {}, diagnosis: 'periodontitis', stage: 'stage_2', extent: 'localized', grade: 'grade_b',
        recall_interval_months: 6,
        next_recall_date: opts.nextRecallDate ? parseDate(opts.nextRecallDate) : null,
        confirmed_at: new Date(), confirmed_by: ctx.doctorId,
      },
    });
    return exam.id;
  };

  it('lists a confirmed assessment\'s recall as a `recall` row in the follow-up list', async () => {
    await confirmedAssessment({ patientId: ctx.patientId, nextRecallDate: dayFromToday(5) });
    const rows = await rowsOf(app, ctx.receptionistToken);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'recall', follow_up_date: dayFromToday(5), overdue: false });
    expect(rows[0].patient.id).toBe(ctx.patientId);
    expect(rows[0].provider.id).toBe(ctx.doctorId);
  });

  it('marks a past recall date overdue', async () => {
    await confirmedAssessment({ patientId: ctx.otherPatientId, nextRecallDate: dayFromToday(-3) });
    const rows = await rowsOf(app, ctx.receptionistToken);
    const row = rows.find((r) => r.patient.id === ctx.otherPatientId);
    expect(row?.overdue).toBe(true);
  });

  it('drops a recall once a later exam of the same patient has been completed', async () => {
    const supersededPatient = ctx.inactivePatientId;
    await confirmedAssessment({ patientId: supersededPatient, nextRecallDate: dayFromToday(5), examDate: dayFromToday(-60), completedExamDate: dayFromToday(-60) });
    // A later, unrelated completed exam of the same patient (no assessment of its own) supersedes the recall.
    await prisma.perioExam.create({
      data: {
        branch_id: ctx.branchId, patient_id: supersededPatient, examiner_id: ctx.doctorId,
        exam_date: parseDate(dayFromToday(-10)), status: 'completed', was_completed: true,
        completed_at: parseDate(dayFromToday(-10)), completed_by: ctx.doctorId,
      },
    });
    const rows = await rowsOf(app, ctx.receptionistToken);
    expect(rows.find((r) => r.patient.id === supersededPatient)).toBeUndefined();
  });

  describe('recall_due alert', () => {
    const viewerFor = (userId: string) => ({
      id: userId, organization_id: ctx.organizationId, branch_id: ctx.branchId, is_provider: true,
      permissions: new Set(['perio_chart:read']), scopes: {}, today: today(),
    });

    it('fires danger for an overdue recall and nothing for a future one, scoped to perio_chart:read', async () => {
      await resetDb();
      ctx = await seedIntakeContext(app);
      await confirmedAssessment({ patientId: ctx.patientId, nextRecallDate: dayFromToday(-2) });
      await confirmedAssessment({ patientId: ctx.otherPatientId, nextRecallDate: dayFromToday(30) });

      const { items } = await buildAlerts(viewerFor(ctx.doctorId));
      const recallItems = items.filter((i) => i.kind === 'recall_due');
      expect(recallItems).toHaveLength(1);
      expect(recallItems[0]).toMatchObject({ severity: 'danger', title_key: 'alerts.recall_due' });
      expect(recallItems[0].params.patient_id).toBe(ctx.patientId);
    });

    it('is skipped for a viewer without perio_chart:read', async () => {
      const { items } = await buildAlerts({
        id: ctx.doctorId, organization_id: ctx.organizationId, branch_id: ctx.branchId, is_provider: true,
        permissions: new Set(['appointments:read']), scopes: {}, today: today(),
      });
      expect(items.filter((i) => i.kind === 'recall_due')).toHaveLength(0);
    });
  });
});
