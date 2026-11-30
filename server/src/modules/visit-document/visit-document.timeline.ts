/**
 * v1.63.14 (MVP §29 VD12) - the patient's medical reports as a patient-timeline source, gated on `visit_documents:read` (a caller without the grant sees neither the entries nor
 * the type): issued and cancelled ones, dated by their issue, with the number (a cancelled one with its reason).
 */
import * as repo from './visit-document.repository';
import { REST_KIND } from './visit-document.constants';
import { registerTimelineSource, type TimelineItem } from '../patient/patient.timeline';

const actorOf = (u: { id: string; first_name: string; last_name: string } | null) => (u ? { id: u.id, name: `${u.first_name} ${u.last_name}` } : null);

registerTimelineSource({
  type: 'visit_document',
  permission: 'visit_documents:read',
  load: async (patientId, organizationId, _viewer, page) => {
    const rows = await repo.timelineRows(patientId, organizationId, page);
    return rows.map(
      (d): TimelineItem => ({
        id: d.id,
        type: 'visit_document',
        date: d.issued_at.toISOString(),
        title_key: d.kind === REST_KIND ? `timeline.medical_rest_${d.status}` : `timeline.visit_document_${d.status}`,
        title_params: { number: d.number },
        status: d.status,
        description: d.status === 'cancelled' ? d.cancel_reason : null,
        actor: actorOf(d.issuer),
        ref: { entity_type: 'visit_document', id: d.id },
      }),
    );
  },
});
