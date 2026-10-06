/** Spec research R13 (T046) — registers the treatment plan as a patient-timeline source, gated on
 * `treatment_plans:read` (FR-023): a caller without the grant sees neither the items nor the type. */
import * as repo from './treatment-plan.repository';
import { registerTimelineSource } from '../patient/patient.timeline';

registerTimelineSource({
  type: 'treatment_plan',
  permission: 'treatment_plans:read',
  load: async (patientId, organizationId, _viewer, page) => {
    const rows = await repo.findPlansForTimeline(patientId, organizationId, page);
    return rows.map((p) => ({
      id: p.id,
      type: 'treatment_plan',
      date: p.created_at.toISOString(),
      title_key: 'timeline.treatment_plan',
      title_params: { number: p.plan_number, title: p.title },
      status: p.status,
      description: null,
      ref: { entity_type: 'treatment_plan', id: p.id },
    }));
  },
});
