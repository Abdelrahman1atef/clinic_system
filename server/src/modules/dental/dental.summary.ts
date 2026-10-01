/**
 * 021 research R4 (MVP v1.16 §7 rule 8): the patient hub's chart part — teeth with an open (not treated) condition,
 * counted by condition type as the chart's own summary counts them — registered as a summary source.
 */
import * as repo from './dental.repository';
import { registerSummarySource } from '../patient/patient.summary';

registerSummarySource({
  key: 'conditions_by_type',
  permission: 'dental_chart:read',
  load: async (patientId, organizationId) => {
    const teethByType = new Map<string, Set<string>>();
    for (const row of await repo.findOpenConditionsOfPatient(patientId, organizationId)) {
      const teeth = teethByType.get(row.condition) ?? new Set<string>();
      teeth.add(row.tooth_record_id);
      teethByType.set(row.condition, teeth);
    }
    return Object.fromEntries([...teethByType.entries()].map(([type, teeth]) => [type, teeth.size]));
  },
});
