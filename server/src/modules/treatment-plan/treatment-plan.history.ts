/**
 * 021 research R6 (MVP v1.16 §7 rule 10): the planned items on a tooth (or its primary / permanent counterpart), of
 * every plan, registered as a tooth-history source. Treatment Plans Read; a cancelled item or plan is listed with its
 * state (§21 hub edge case 5).
 */
import * as repo from './treatment-plan.repository';
import { isoDate } from '../../shared/time';
import { toothSiteNumbers } from '../../shared/teeth';
import { registerToothHistorySource } from '../patient/patient.tooth-history';

registerToothHistorySource({
  key: 'plans',
  kinds: ['plans'],
  permission: 'treatment_plans:read',
  load: async (patientId, organizationId, toothNumber) => {
    const rows = await repo.findToothItems(patientId, organizationId, toothSiteNumbers(toothNumber));
    return rows.map((item) => {
      const plan = item.treatment_phase.treatment_plan;
      return {
        kind: 'plans',
        occurred_at: item.created_at.toISOString(),
        source: { type: 'treatment_plan', id: plan.id, number: plan.plan_number },
        data: {
          tooth_number: item.tooth_number ?? toothNumber,
          item_id: item.id, name: item.name, dental_kind: item.dental_kind, surfaces: item.tooth_surfaces, status: item.status,
          scheduled_date: item.scheduled_date ? isoDate(item.scheduled_date) : null,
          completed_date: item.completed_date ? isoDate(item.completed_date) : null,
          plan_title: plan.title, plan_status: plan.status,
        },
      };
    });
  },
});
