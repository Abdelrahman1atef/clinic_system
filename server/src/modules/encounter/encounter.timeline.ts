/** Spec §9 research R7: registers the encounter as a patient-timeline source (module import = registration). */
import * as repo from './encounter.repository';
import { registerTimelineSource } from '../patient/patient.timeline';

/** 017 R10: diagnosis-kind findings only, primary first. */
const diagnosesOf = (rows: Awaited<ReturnType<typeof repo.findForTimeline>>[number]['diagnoses']) =>
  rows
    .filter((d) => d.kind === 'diagnosis')
    .sort((a, b) => Number(b.type === 'primary') - Number(a.type === 'primary'));

registerTimelineSource({
  type: 'encounter',
  // 021 (MVP v1.16 §7 rules 8–9): visit content — complaint, diagnoses, procedures — is for Encounters readers only.
  permission: 'encounters:read',
  load: async (patientId, _organizationId, _viewer, page) => {
    const rows = await repo.findForTimeline(patientId, page);
    return rows.map((e) => ({
      id: e.id,
      type: 'encounter',
      date: e.encounter_date.toISOString(),
      title_key: 'timeline.encounter',
      title_params: {
        number: e.encounter_number,
        complaint: e.chief_complaint ?? '',
        diagnoses: diagnosesOf(e.diagnoses).map((d) => d.name).join(', '),
        diagnoses_ar: diagnosesOf(e.diagnoses).map((d) => d.name_ar || d.name).join('، '),
        procedures: e.procedures.map((p) => p.name).join(', '),
      },
      status: e.status,
      description: e.chief_complaint ?? null,
      actor: { id: e.provider.id, name: `${e.provider.first_name} ${e.provider.last_name}` },
      edited: e.reopened_at
        ? { at: e.reopened_at.toISOString(), by: e.reopened_by_user ? { id: e.reopened_by_user.id, name: `${e.reopened_by_user.first_name} ${e.reopened_by_user.last_name}` } : null, reason: e.reopen_reason ?? null }
        : null,
      // #538: the visit was closed with nothing recorded - the timeline says so, and why.
      closed_empty: e.closed_empty_at && e.closed_empty_reason ? { at: e.closed_empty_at.toISOString(), reason: e.closed_empty_reason } : null,
      ref: { entity_type: 'encounter', id: e.id },
    }));
  },
});
