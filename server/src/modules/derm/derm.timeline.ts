/**
 * 038 (MVP v1.34 §27.3 DM9) — the patient's dermatology history as a patient-timeline source, gated on `derm_chart:read`
 * (a caller without the grant sees neither the entries nor the type): lesions added, observations (with how many
 * photographs), biopsies with their current state (taken, resulted with the diagnosis, cancelled).
 */
import * as repo from './derm.repository';
import { isoDate } from '../../shared/time';
import { registerTimelineSource, type TimelineItem } from '../patient/patient.timeline';

const actorOf = (u: { id: string; first_name: string; last_name: string } | null) => (u ? { id: u.id, name: `${u.first_name} ${u.last_name}` } : null);

registerTimelineSource({
  type: 'derm',
  permission: 'derm_chart:read',
  load: async (patientId, organizationId, _viewer, page) => {
    const [lesions, observations, biopsies] = await repo.timelineRows(patientId, organizationId, page);
    const items: TimelineItem[] = [
      ...lesions.map((l) => ({
        id: l.id,
        type: 'derm',
        date: l.created_at.toISOString(),
        title_key: 'timeline.derm_lesion_added',
        title_params: { number: l.number, body_site: l.body_site, side: l.side, lesion_type: l.lesion_type },
        status: l.status,
        description: l.note,
        actor: actorOf(l.creator),
        ref: { entity_type: 'derm_lesion', id: l.id },
      })),
      ...observations.map((o) => ({
        id: o.id,
        type: 'derm',
        date: o.created_at.toISOString(),
        title_key: 'timeline.derm_observation',
        title_params: { number: o.lesion.number, date: isoDate(o.observed_on), photos: o._count.photos, size_mm: o.size_mm === null ? '' : Number(o.size_mm) },
        status: null,
        description: o.note,
        actor: actorOf(o.recorder),
        ref: { entity_type: 'derm_lesion', id: o.lesion_id },
      })),
      ...biopsies.map((b) => ({
        id: b.id,
        type: 'derm',
        date: b.created_at.toISOString(),
        title_key: b.status === 'resulted' ? 'timeline.derm_biopsy_resulted' : b.status === 'cancelled' ? 'timeline.derm_biopsy_cancelled' : 'timeline.derm_biopsy_taken',
        title_params: {
          number: b.lesion.number,
          method: b.method,
          date: isoDate(b.taken_on),
          diagnosis: b.diagnosis_item?.name ?? b.diagnosis_text ?? '',
          diagnosis_ar: b.diagnosis_item?.name_ar ?? b.diagnosis_text ?? '',
        },
        status: b.status,
        description: b.status === 'cancelled' ? b.cancel_reason : null,
        actor: actorOf(b.resulter ?? b.recorder),
        ref: { entity_type: 'derm_lesion', id: b.lesion_id },
      })),
    ];
    return items;
  },
});
