/**
 * 021 research R4 (MVP v1.16 §7 rule 8, FR-004): the patient hub's plans part — the open plans with completed /
 * total items (cancelled items not counted) — registered as a summary source. Treatment Plans Read: the
 * Receptionist's (b) read is a full read (§11 rule 16), so they receive it too.
 */
import * as repo from './treatment-plan.repository';
import { registerSummarySource } from '../patient/patient.summary';
import type { PlanStatus } from './treatment-plan.constants';

/** As the patient's plan list orders them (§11 US4): the plans being worked on first. */
const STATUS_ORDER: Partial<Record<PlanStatus, number>> = { in_progress: 0, accepted: 1, presented: 2, draft: 3 };

registerSummarySource({
  key: 'active_plans',
  permission: 'treatment_plans:read',
  load: async (patientId, organizationId) => {
    const plans = await repo.findActivePlans(patientId, organizationId);
    return plans
      .map((plan) => {
        const items = plan.phases.flatMap((phase) => phase.procedures).filter((item) => item.status !== 'cancelled');
        return {
          id: plan.id,
          plan_number: plan.plan_number,
          title: plan.title,
          status: plan.status,
          completed_items: items.filter((item) => item.status === 'completed').length,
          total_items: items.length,
        };
      })
      .sort((a, b) => (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9));
  },
});
