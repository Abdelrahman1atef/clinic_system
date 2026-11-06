/**
 * 058 (MVP v1.58 §12 rule 33, FR-005, research): what an approval does to billing - written in the transaction that won the
 * transition, under the plan row lock, so a repeated approval never creates a second item or agreement version (SC-005).
 *
 *  - per-session plan (or one with no agreement): a planned procedure at the approved amount in the plan's last open phase, or in a
 *    new phase *Additional* when none is open, marked with the request - billable like any planned item;
 *  - fixed-price plan (057): agreement version n+1 with `agreed_total += amount` (a by-phase agreement adds it to its last phase so the
 *    phase amounts still add up), the previous version superseded, the reason naming the request;
 *  - emergency work recorded before the approval (US4): the procedure becomes the work of a (completed) planned item at the approved
 *    amount - on a per-session plan billed once through it, on a fixed plan covered by the agreement.
 */
import { fromUnits, toUnits } from '../../shared/currency-context';
import * as repo from './additional-cost.repository';
import { ADDITIONAL_PHASE_NAME } from './additional-cost.constants';

export interface EffectInput {
  id: string;
  treatment_plan_id: string;
  proposed_amount: { toString(): string };
  currency: string;
  description: string | null;
  kind: string;
  service_id: string | null;
  tooth_number: number | null;
}

export interface EffectResult {
  planned_procedure_id: string | null;
  plan_agreement_id: string | null;
}

const reasonOf = (r: EffectInput) => `Additional cost approved: ${r.description ?? r.kind} (request ${r.id})`;

/** The phase a new item goes to: the plan's last phase that is not finished, else a new one. */
const phaseFor = async (tx: repo.Tx, plan: Awaited<ReturnType<typeof repo.findPlanForEffect>>): Promise<string> => {
  const open = [...plan.phases].reverse().find((p) => p.status !== 'completed');
  if (open) return open.id;
  const max = await repo.maxPhaseSort(tx, plan.id);
  const created = await repo.createPhase(tx, {
    treatment_plan_id: plan.id,
    phase_number: (max._max.phase_number ?? 0) + 1,
    name: ADDITIONAL_PHASE_NAME,
    sort_order: (max._max.sort_order ?? 0) + 1,
  });
  return created.id;
};

/** The agreement version n+1: the total raised by the amount, a by-phase agreement adding it to its last live phase. */
const raiseAgreement = async (tx: repo.Tx, plan: Awaited<ReturnType<typeof repo.findPlanForEffect>>, request: EffectInput, decider: string) => {
  const live = await repo.findLiveAgreement(tx, plan.id);
  if (!live) return null;
  const extra = toUnits(request.proposed_amount.toString());
  let phase_amounts = (live.phase_amounts as { phase_id: string; amount: string }[] | null) ?? null;
  if (live.billing_schedule === 'by_phase' && phase_amounts && phase_amounts.length > 0) {
    const order = new Map(plan.phases.map((p, i) => [p.id, i] as const));
    const last = phase_amounts.reduce((best, row) => ((order.get(row.phase_id) ?? -1) >= (order.get(best.phase_id) ?? -1) ? row : best), phase_amounts[0]);
    phase_amounts = phase_amounts.map((row) => (row === last ? { phase_id: row.phase_id, amount: fromUnits(toUnits(row.amount) + extra) } : row));
  }
  return repo.supersedeWith(tx, live.id, {
    treatment_plan_id: plan.id,
    version: live.version + 1,
    pricing_mode: live.pricing_mode,
    agreed_total: fromUnits(toUnits(live.agreed_total.toString()) + extra),
    currency: live.currency,
    billing_schedule: live.billing_schedule,
    phase_amounts,
    vat_snapshot: live.vat_snapshot as never,
    accepted_by: decider,
    reason: reasonOf(request),
  });
};

export const applyApproval = async (tx: repo.Tx, request: EffectInput, decider: string): Promise<EffectResult> => {
  const plan = await repo.findPlanForEffect(tx, request.treatment_plan_id);
  const emergency = await repo.findLinkedProcedure(tx, request.id);
  const amount = fromUnits(toUnits(request.proposed_amount.toString()));
  const fixed = plan.pricing_mode === 'fixed_plan';

  let plan_agreement_id: string | null = null;
  if (fixed) plan_agreement_id = (await raiseAgreement(tx, plan, request, decider))?.id ?? null;

  // A fixed plan with no emergency work needs no item: the agreement alone carries the cost (FR-005).
  if (fixed && plan_agreement_id && !emergency) return { planned_procedure_id: null, plan_agreement_id };

  const service = request.service_id ? await repo.findServiceDetail(tx, request.service_id) : null;
  const phase_id = await phaseFor(tx, plan);
  const sort = await repo.maxItemSort(tx, phase_id);
  const item = await repo.createPlannedItem(tx, {
    treatment_phase_id: phase_id,
    service_id: service?.id ?? null,
    provider_id: plan.provider_id,
    tooth_number: request.tooth_number,
    dental_kind: request.tooth_number ? (service?.dental_kind ?? null) : null,
    name: (request.description ?? service?.name ?? 'Additional cost').slice(0, 255),
    amount,
    sort_order: (sort._max.sort_order ?? 0) + 1,
    additional_cost_request_id: request.id,
    procedure_id: emergency?.id ?? null,
    completed_date: emergency ? new Date() : null,
  });
  if (emergency) await repo.linkProcedureToItem(tx, emergency.id, { planned_procedure_id: item.id, treatment_plan_id: plan.id, unit_price: amount });
  return { planned_procedure_id: item.id, plan_agreement_id };
};
