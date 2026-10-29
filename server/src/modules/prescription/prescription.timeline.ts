/**
 * 053 (MVP v1.51 §7, §28 RX20) — the patient's prescriptions as a patient-timeline source, gated on `prescriptions:read` (a
 * caller without the grant sees neither the entries nor the type): issued and cancelled ones, dated by their issue, with the
 * number and the drugs (a cancelled one with its reason).
 */
import * as repo from './prescription.repository';
import { registerTimelineSource, type TimelineItem } from '../patient/patient.timeline';

const actorOf = (u: { id: string; first_name: string; last_name: string } | null) => (u ? { id: u.id, name: `${u.first_name} ${u.last_name}` } : null);

registerTimelineSource({
  type: 'prescription',
  permission: 'prescriptions:read',
  load: async (patientId, organizationId, _viewer, page) => {
    const rows = await repo.timelineRows(patientId, organizationId, page);
    return rows.flatMap((p): TimelineItem[] =>
      p.issued_at
        ? [
            {
              id: p.id,
              type: 'prescription',
              date: p.issued_at.toISOString(),
              title_key: p.status === 'cancelled' ? 'timeline.prescription_cancelled' : 'timeline.prescription_issued',
              title_params: { number: p.number ?? '', drugs: p.items.map((i) => i.generic_name).join(', ') },
              status: p.status,
              description: p.status === 'cancelled' ? p.cancel_reason : null,
              actor: actorOf(p.prescriber),
              ref: { entity_type: 'prescription', id: p.id },
            },
          ]
        : [],
    );
  },
});
