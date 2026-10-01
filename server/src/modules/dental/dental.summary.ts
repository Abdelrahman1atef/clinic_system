/**
 * 021 research R4 (MVP v1.16 §7 rule 8): the patient hub's chart part — teeth with an open (not treated) condition,
 * counted by condition type as the chart's own summary counts them — registered as a summary source. 021 US2 adds
 * the teeth themselves (`condition_teeth`), so the *Conditions by type* card can open each tooth's history (FR-012).
 */
import * as repo from './dental.repository';
import { TEETH } from '../../shared/teeth';
import { registerSummarySource } from '../patient/patient.summary';

/** Chart order: permanent before primary, then upper right → upper left → lower left → lower right (§10). */
const chartOrder = (n: number) => {
  const info = TEETH.get(n);
  return info ? (info.dentition === 'permanent' ? 0 : 100) + info.order : 1000 + n;
};

const openTeethByType = async (patientId: string, organizationId: string) => {
  const teethByType = new Map<string, Map<string, number>>();
  for (const row of await repo.findOpenConditionsOfPatient(patientId, organizationId)) {
    const teeth = teethByType.get(row.condition) ?? new Map<string, number>();
    teeth.set(row.tooth_record_id, row.tooth_record.tooth_number);
    teethByType.set(row.condition, teeth);
  }
  return teethByType;
};

registerSummarySource({
  key: 'conditions_by_type',
  permission: 'dental_chart:read',
  load: async (patientId, organizationId) =>
    Object.fromEntries([...(await openTeethByType(patientId, organizationId)).entries()].map(([type, teeth]) => [type, teeth.size])),
});

registerSummarySource({
  key: 'condition_teeth',
  permission: 'dental_chart:read',
  load: async (patientId, organizationId) =>
    Object.fromEntries(
      [...(await openTeethByType(patientId, organizationId)).entries()].map(([type, teeth]) => [type, [...teeth.values()].sort((a, b) => chartOrder(a) - chartOrder(b))])
    ),
});
