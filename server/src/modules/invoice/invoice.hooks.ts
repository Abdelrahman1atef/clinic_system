/**
 * 022 research R4, R11: where billing reacts to other modules, registered on import (`invoice.routes.ts`):
 * - `onEncounterCompleted`: the visit's draft invoice, whose id joins the completion response;
 * - `onEncounterCancelled`: a cancelled (reopened) visit's draft is cancelled with the reason `visit cancelled`;
 * - `guardProcedureChange` (v1.63.8, §12 rule 44, §21 Billing 5): changing a locked field of, or cancelling, a procedure that is billed on an issued invoice is
 *   refused (409 `procedure.billed_locked`) until a credit note covers its line - the way out is a return request;
 * - the hub summary's `balance` (US5: billed, paid, credits, outstanding, insurer pending);
 * - the Today board's `invoice` card field: `{ id, status, patient_balance }` of the visit's live invoice, filled only
 *   for a caller who holds Invoices Read (the seam has no permission field, so the check lives here);
 * - the Today board's `billing_state` card field (MVP v1.17 §12 rule 27, revised 2026-10-08): invoiced / no charge / not
 *   invoiced of each completed visit, under the same check;
 * - 037 (MVP v1.33 §8 rule 21, §12 rules 28–29): the `checkin_invoice` card field (the consultation paid at reception — a
 *   doctor's summary view gets its state only), the `consultation_fee` card field (Invoices Create holders: whether *Check in and
 *   pay* has something to collect), and `invoice` falling back to the check-in invoice for a visit without its own.
 * - 039 (MVP v1.35 §8 rule 22, §12 rule 33): the appointment module's check-in gate — whether the consultation must be paid before
 *   the waiting room (a check-in then waits at the desk as Awaiting payment).
 * - 049 (MVP v1.47 §5 SR4–SR5): those gates refuse a fee never chosen (`setup_required`); the walk-in check-in asks before its
 *   appointment is made; the `fee_missing` card field tells the board why a card offers no *Check in*.
 * - 052 (MVP v1.50 §12 rules 19, 38–39, §8 rule 21): `beforeEncounterCancel` refuses to cancel a visit whose issued invoice is not
 *   fully credited; the `invoice` card field shows the invoice a visit shows among several, with its `source`.
 */
import { registerClinicalHooks } from '../../shared/clinical-hooks';
import { registerOwingLookup } from '../../shared/billing-events';
import { registerCheckInPaymentGate, registerWalkInFeeCheck, registerWalkInVisitGate } from '../../shared/checkin-payment';
import { registerSummarySource } from '../patient/patient.summary';
import { registerTodayCardField, type TodayAppointmentRef } from '../appointment/appointment.today';
import * as permissionService from '../permission/permission.service';
import * as invoiceService from './invoice.service';
import * as returnService from './invoice.return';
import { boardCategories } from '../encounter/encounter.visit-category';

// 060 (MVP v1.60 §12 rule 40): the appointment module asks, through the seam, what a patient owes from earlier invoices.
registerOwingLookup((arrival) => invoiceService.owingOnArrival(arrival));

registerClinicalHooks({
  // v1.63.8 (MVP §12 rule 44): a billed service is locked - a locked field or a cancel on a procedure that is on an issued invoice is refused inside the save's own
  // transaction (replaces the v1.17 warning `billing.credit_note_suggested`); the way out is a return request.
  guardProcedureChange: (ctx) => returnService.guardProcedureChange(ctx),
  onProcedureRemoved: (ctx) => returnService.reconcileProcedureRemoval(ctx),
  // MVP v1.17 §12 rules 13 and 27: the draft when there is something to bill, otherwise the visit's no-charge reason — merged into the
  // completion response (`invoice_id` only when a live invoice stands for the visit).
  onEncounterCompleted: async ({ actor, encounter }) => (await invoiceService.draftOnCompletion(encounter.id, actor)) ?? undefined,
  // A reopened visit that is cancelled keeps no live draft (refresh and issue also refuse a cancelled visit's invoice).
  onEncounterCancelled: async ({ actor, encounter }) => {
    await invoiceService.cancelDraftOfCancelledVisit(encounter.id, actor);
  },
  // 052 (MVP v1.50 §12 rule 19): inside the cancel's transaction — refused while an issued invoice of the visit is not fully credited.
  beforeEncounterCancel: async ({ actor, encounter, tx }) => {
    await invoiceService.assertVisitCancellable(tx, encounter.id, actor.organization_id);
  },
});

/** The seam has no permission field: a board field about money is filled only for a caller who holds Invoices Read. */
const invoiceGrant = async (actorId: string, action: 'read' | 'create') =>
  ((await permissionService.effectivePermissions(actorId)) ?? []).find((p) => p.resource === 'invoices' && p.action === action) ?? null;
const readsInvoices = async (actorId: string) => !!(await invoiceGrant(actorId, 'read'));

/** One board lookup by visit, mapped back to the appointments that carry a visit. */
const byAppointment = async <T>(appointments: TodayAppointmentRef[], load: (encounterIds: string[]) => Promise<Map<string, T>>) => {
  const encounterIds = appointments.map((a) => a.encounter_id).filter((id): id is string => !!id);
  if (encounterIds.length === 0) return new Map<string, unknown>();
  const byEncounter = await load(encounterIds);
  const values = new Map<string, unknown>();
  for (const a of appointments) {
    const value = a.encounter_id ? byEncounter.get(a.encounter_id) : undefined;
    if (value) values.set(a.id, value);
  }
  return values;
};

registerTodayCardField({
  key: 'invoice',
  fallback: null,
  load: async (appointments, actor) => {
    if (!(await readsInvoices(actor.id))) return new Map();
    const values = await byAppointment(appointments, invoiceService.todayInvoices);
    // 037 (rule 29): a visit without a live invoice of its own is billed by its appointment's check-in invoice. 052 (MVP v1.50 §8
    // rule 21): `source` tells the board an open visit's sent bill (`visit`) from the consultation paid at reception (`check_in`).
    const without = appointments.filter((a) => a.encounter_id && !values.has(a.id)).map((a) => a.id);
    for (const [id, value] of await invoiceService.todayCheckIns(without, 'all')) values.set(id, { ...value, source: 'check_in' });
    return values;
  },
});

// 037 (MVP v1.33 §8 rule 21): the consultation paid at reception — every card with a live check-in invoice shows its chip.
registerTodayCardField({
  key: 'checkin_invoice',
  fallback: null,
  load: async (appointments, actor) => {
    const grant = await invoiceGrant(actor.id, 'read');
    if (!grant) return new Map();
    return invoiceService.todayCheckIns(appointments.map((a) => a.id), grant.scope === 'all' ? 'all' : 'summary');
  },
});

// 037: the fee *Check in and pay* would collect — for who may prepare the invoice (the front desk), from the board's categories.
registerTodayCardField({
  key: 'consultation_fee',
  fallback: null,
  load: async (appointments, actor) => {
    if (!(await invoiceGrant(actor.id, 'create'))) return new Map();
    return invoiceService.todayConsultationFees(appointments, await boardCategories(appointments, actor), actor.organization_id);
  },
});

// 049 (MVP v1.47 §8 rule 22, §5 SR5 a): the card's provider has no fee chosen for its category while the clinic collects first —
// its check-in would be refused, so every board shows why (a yes / no, nothing about money; `false` when unknown).
registerTodayCardField({
  key: 'fee_missing',
  fallback: false,
  load: async (appointments, actor) => invoiceService.todayFeesMissing(appointments, await boardCategories(appointments, actor), actor.organization_id),
});

// 041 (MVP v1.40 §8 rule 25): *Fee taken by* — who recorded each payment of the check-in fee, for Payments Read holders only
// (`null` for everyone else: no recorder, amount or method reaches them).
registerTodayCardField({
  key: 'fee_payments',
  fallback: null,
  load: async (appointments, actor) => {
    const reads = ((await permissionService.effectivePermissions(actor.id)) ?? []).some((p) => p.resource === 'payments' && p.action === 'read');
    return reads ? invoiceService.todayFeePayments(appointments.map((a) => a.id)) : new Map();
  },
});

// MVP v1.17 §12 rule 27 (R9): `{ state, reason, plan_invoice_id? }` of each completed visit — *No charge* cards offer no *Create invoice*.
registerTodayCardField({
  key: 'billing_state',
  fallback: null,
  load: async (appointments, actor) => ((await readsInvoices(actor.id)) ? byAppointment(appointments, invoiceService.todayBillingStates) : new Map()),
});

// The hub's header chip and Overview card: a doctor's summary scope sees the same totals (no payment rows).
registerSummarySource({
  key: 'balance',
  permission: 'invoices:read',
  load: (patientId, organizationId) => invoiceService.patientBalance(patientId, organizationId),
});

// 039 (MVP v1.35 §8 rule 22): a check-in waits at the desk while the consultation is due.
registerCheckInPaymentGate(invoiceService.checkInPaymentDue);
// Owner 2026-10-23 (MVP v1.37 §8 rule 22): a doctor's walk-in visit passes the desk while the consultation is due.
registerWalkInVisitGate(invoiceService.walkInVisitPaymentDue);
// 049 (MVP v1.47 §8 rule 23): the desk's walk-in check-in is refused before its appointment is made when the fee was never chosen.
registerWalkInFeeCheck(invoiceService.assertWalkInFeeSet);
