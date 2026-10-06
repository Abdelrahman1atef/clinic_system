/** Spec §10 P7 / 019 research R9 — completed periodontal exams as a patient-timeline source, gated on
 * `perio_chart:read`: a caller without the grant sees neither the entries nor the type. */
import * as repo from './perio.repository';
import { isoDate } from '../../shared/time';
import { registerTimelineSource } from '../patient/patient.timeline';

registerTimelineSource({
  type: 'perio_exam',
  permission: 'perio_chart:read',
  load: async (patientId, organizationId, _viewer, page) => {
    const rows = await repo.findCompletedForTimeline(patientId, organizationId, page);
    return rows.map((exam) => {
      const summary = (exam.summary ?? {}) as { bop_pct?: number | null; sites_ge4?: number };
      return {
        id: exam.id,
        type: 'perio_exam',
        date: (exam.completed_at ?? exam.exam_date).toISOString(),
        title_key: 'timeline.perio_exam',
        title_params: {
          date: isoDate(exam.exam_date), bop_pct: summary.bop_pct ?? 0, sites_4mm: summary.sites_ge4 ?? 0,
          exam_type: exam.exam_type, exam_type_label: exam.exam_type_label,
        },
        status: 'completed',
        description: null,
        actor: { id: exam.examiner.id, name: `${exam.examiner.first_name} ${exam.examiner.last_name}` },
        ref: { entity_type: 'perio_exam', id: exam.id },
      };
    });
  },
});
