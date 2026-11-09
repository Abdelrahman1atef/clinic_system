/**
 * 062 FR-030: treatment plans for the harness - plain data typed with the client's API types, in the shape `GET /treatment-plans/:id` answers. The totals are what the plan repository
 * stores: `total_estimated` is the sum of `final_price` over the items that are NOT cancelled, the plan's own discount comes off that.
 */
import type { PlanDetail, PlannedProcedureView } from '@client/api/treatment-plans';

const item = (id: string, phase: string, name: string, over: Partial<PlannedProcedureView>): PlannedProcedureView =>
  ({
    id, treatment_phase_id: phase, service_id: null, service: null, provider_id: null, provider: null, tooth_number: null, tooth_surfaces: [], dental_kind: null, name,
    estimated_price: '0.00', discount: '0.00', final_price: '0.00', status: 'planned', scheduled_date: null, completed_date: null, procedure: null, notes: null, sort_order: 1,
    source_planned_procedure_id: null, ...over,
  }) as PlannedProcedureView;

const base = {
  patient: { id: 'p1', first_name: 'Sara', last_name: 'Ali', patient_number: 'P-00001', first_name_ar: 'سارة', last_name_ar: 'علي' },
  provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor', first_name_ar: 'دينا', last_name_ar: '' },
  progress: { completed: 0, total: 4 }, created_at: '2026-11-01T08:00:00.000Z', presented_at: '2026-11-02T08:00:00.000Z', accepted_at: '2026-11-03T09:00:00.000Z', completed_at: null,
  cancelled_at: null, amends_plan_id: null, description: null, notes: null, acknowledgment_method: null, acknowledgment_note: null, cancel_reason: null, encounter: null, amends: null,
  amended_by: null, superseded_items: [],
};

/** Per session: a phase with a discounted filling, a phase whose root canal was CANCELLED (it is in no total), and the plan's own discount of 50. */
export const perSessionPlan = (): PlanDetail =>
  ({
    ...base, id: 'tp1', plan_number: 'TP-2026-00007', title: 'Upper right rehabilitation', status: 'accepted', pricing_mode: 'per_session', agreement: null,
    total_estimated: '500.00', total_discount: '50.00', total_final: '450.00',
    phases: [
      {
        id: 'ph1', treatment_plan_id: 'tp1', phase_number: 1, name: 'Restorative', description: null, status: 'pending', sort_order: 1,
        procedures: [
          item('i1', 'ph1', 'Crown', { tooth_number: 14, estimated_price: '300.00', final_price: '300.00' }),
          item('i2', 'ph1', 'Composite filling', { tooth_number: 3, tooth_surfaces: ['O'], estimated_price: '120.00', discount: '20.00', final_price: '100.00' }),
        ],
      },
      {
        id: 'ph2', treatment_plan_id: 'tp1', phase_number: 2, name: 'Endodontic and hygiene', description: null, status: 'pending', sort_order: 2,
        procedures: [
          item('i3', 'ph2', 'Root canal treatment', { tooth_number: 15, estimated_price: '500.00', final_price: '500.00', status: 'cancelled' }),
          item('i4', 'ph2', 'Scaling and polishing', { estimated_price: '100.00', final_price: '100.00', status: 'scheduled' }),
        ],
      },
    ],
  }) as unknown as PlanDetail;

/** Fixed price (057): the items are estimates, the agreed total 1,200.00 is billed by phase (700.00 and 500.00). */
export const fixedPlan = (): PlanDetail =>
  ({
    ...base, id: 'tp2', plan_number: 'TP-2026-00008', title: 'Full mouth rehabilitation', status: 'in_progress', pricing_mode: 'fixed_plan',
    total_estimated: '1500.00', total_discount: '0.00', total_final: '1500.00',
    agreement: { id: 'ag1', version: 1, pricing_mode: 'fixed_plan', agreed_total: '1200.00', currency: 'SAR', billing_schedule: 'by_phase', phase_amounts: [{ phase_id: 'ph1', amount: '700.00' }, { phase_id: 'ph2', amount: '500.00' }], accepted_at: '2026-11-03T09:00:00.000Z', accepted_by: 'u2' },
    phases: [
      { id: 'ph1', treatment_plan_id: 'tp2', phase_number: 1, name: 'Surgical', description: null, status: 'pending', sort_order: 1, procedures: [item('j1', 'ph1', 'Extraction', { tooth_number: 18, estimated_price: '400.00', final_price: '400.00' }), item('j2', 'ph1', 'Implant', { tooth_number: 19, estimated_price: '400.00', final_price: '400.00' })] },
      { id: 'ph2', treatment_plan_id: 'tp2', phase_number: 2, name: 'Prosthetic', description: null, status: 'pending', sort_order: 2, procedures: [item('j3', 'ph2', 'Crown', { tooth_number: 19, estimated_price: '700.00', final_price: '700.00' })] },
    ],
  }) as unknown as PlanDetail;
