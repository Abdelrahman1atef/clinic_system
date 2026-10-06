/**
 * 021 research R15 (MVP v1.16 §10 rule 17, FR-046): the mobility the patient's last completed exam graded on each tooth,
 * registered as a tooth-reading source (module import = registration) — the dental chart shows the newer of its own
 * value and this one. Perio already reads the chart (`toothStatusesByNumber`), so the chart cannot import perio.
 */
import * as repo from './perio.repository';
import { isoDate } from '../../shared/time';
import { registerToothReadingSource } from '../../shared/clinical-hooks';

const DAY_MS = 86_400_000;

registerToothReadingSource(async ({ patient_id, organization_id }) => {
  const exam = await repo.findLastCompletedMobility(patient_id, organization_id);
  if (!exam?.completed_at) return [];
  // Measured on its exam day: the moment it was completed, but no later than the end of that day — an exam entered, or
  // reopened and completed again, after its day does not overtake a chart value recorded in between.
  const at = new Date(Math.min(exam.completed_at.getTime(), exam.exam_date.getTime() + DAY_MS));
  return exam.teeth.map((tooth) => ({
    tooth_number: tooth.tooth_number,
    mobility: tooth.mobility,
    at,
    source: 'perio' as const,
    source_id: exam.id,
    day: isoDate(exam.exam_date),
  }));
});
