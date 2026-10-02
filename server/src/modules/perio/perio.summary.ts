/**
 * 021 research R4 (MVP v1.16 §7 rule 8, FR-001/FR-004): the patient hub's periodontal part — the last completed exam
 * and the one before it, for the header's status and the Overview's change, plus (021 US11, FR-076) the last exam's
 * assessment — stage/grade/recall for the header chip.
 */
import * as repo from './perio.repository';
import { isoDate } from '../../shared/time';
import { personRef } from '../../shared/person';
import { registerSummarySource } from '../patient/patient.summary';

type ExamRow = Awaited<ReturnType<typeof repo.findLatestCompleted>>[number];

const examOf = (exam: ExamRow) => ({
  id: exam.id,
  exam_date: isoDate(exam.exam_date),
  completed_at: exam.completed_at,
  examiner: personRef(exam.examiner),
  summary: exam.summary,
});

registerSummarySource({
  key: 'perio',
  permission: 'perio_chart:read',
  load: async (patientId, organizationId) => {
    const [last, previous] = await repo.findLatestCompleted(patientId, organizationId, 2);
    if (!last) return null;
    const assessment = await repo.findAssessmentByExamId(last.id);
    return {
      last_exam: examOf(last),
      previous_exam: previous ? examOf(previous) : null,
      assessment: assessment
        ? {
            status: assessment.status,
            diagnosis: assessment.diagnosis,
            stage: assessment.stage,
            extent: assessment.extent,
            grade: assessment.grade,
            next_recall_date: assessment.next_recall_date ? isoDate(assessment.next_recall_date) : null,
          }
        : null,
    };
  },
});
