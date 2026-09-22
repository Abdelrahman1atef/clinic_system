/** Spec §9 research R7: registers the encounter as a patient-timeline source (module import = registration). */
import * as repo from './encounter.repository';
import { registerTimelineSource } from '../patient/patient.timeline';

registerTimelineSource({
  type: 'encounter',
  load: async (patientId) => {
    const rows = await repo.findForTimeline(patientId);
    return rows.map((e) => ({
      id: e.id,
      type: 'encounter',
      date: e.encounter_date.toISOString(),
      title_key: 'timeline.encounter',
      title_params: {
        number: e.encounter_number,
        complaint: e.chief_complaint ?? '',
        diagnoses: e.diagnoses.map((d) => d.name).join(', '),
        procedures: e.procedures.map((p) => p.name).join(', '),
      },
      status: e.status,
      description: e.chief_complaint ?? null,
      ref: { entity_type: 'encounter', id: e.id },
    }));
  },
});
