/**
 * 058 (MVP v1.58 §9, FR-005, US4): the check the encounter module makes when a procedure names an additional-cost request - emergency
 * work recorded before the cost is approved. Kept apart from the service so the encounter module imports no notification or patient code.
 *
 * A request can be named while it is still pending (either pending state), of this visit's patient, and by one procedure at a time; the
 * procedure is one unit (the approval prices it at the approved amount). Once decided, an approved request is carried out by its planned
 * item; a rejected, withdrawn or expired one never takes new work.
 */
import { validationError } from '../../shared/errors';
import * as repo from './additional-cost.repository';
import { PENDING_STATUSES } from './additional-cost.constants';

export const assertLinkable = async (request_id: string, ctx: { patient_id: string; procedure_id?: string; quantity: number }): Promise<void> => {
  const fail = (key: string) => validationError([{ field: 'additional_cost_request_id', key }]);
  const row = await repo.findForLink(request_id);
  if (!row || row.treatment_plan.patient_id !== ctx.patient_id) throw fail('additional_cost.link_invalid');
  if (!(PENDING_STATUSES as readonly string[]).includes(row.status)) throw fail('additional_cost.link_closed');
  if (row.procedures.some((p) => p.id !== ctx.procedure_id)) throw fail('additional_cost.link_taken');
  if (ctx.quantity !== 1) throw fail('additional_cost.link_quantity');
};
