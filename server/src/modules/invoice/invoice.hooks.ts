/**
 * 022 research R4, R11: where billing reacts to other modules, registered on import (`invoice.routes.ts`):
 * - `onEncounterCompleted`: the visit's draft invoice, whose id joins the completion response;
 * - `onEncounterCancelled`: a cancelled (reopened) visit's draft is cancelled with the reason `visit cancelled`;
 * - `beforeProcedureSave` (R8, §21 Billing 5): cancelling a procedure that is billed on an issued invoice goes through with the
 *   warning `billing.credit_note_suggested`, so the visit can offer a credit note;
 * - the hub summary's `balance` (US5: billed, paid, credits, outstanding, insurer pending);
 * - the Today board's `invoice` card field: `{ id, status, patient_balance }` of the visit's live invoice, filled only
 *   for a caller who holds Invoices Read (the seam has no permission field, so the check lives here);
 * - the Today board's `billing_state` card field (MVP v1.17 §12 rule 27, revised 2026-10-08): invoiced / no charge / not
 *   invoiced of each completed visit, under the same check.
 */
import { registerClinicalHooks } from '../../shared/clinical-hooks';
import { registerSummarySource } from '../patient/patient.summary';
import { registerTodayCardField, type TodayAppointmentRef } from '../appointment/appointment.today';
import * as permissionService from '../permission/permission.service';
import * as invoiceService from './invoice.service';

registerClinicalHooks({
  beforeProcedureSave: async ({ existingProcedure, status }) => {
    if (status !== 'cancelled' || !existingProcedure || existingProcedure.status === 'cancelled') return;
    const line = await invoiceService.issuedLineOfProcedure(existingProcedure.id);
    return line ? { warnings: ['billing.credit_note_suggested'] } : undefined;
  },
  // MVP v1.17 §12 rules 13 and 27: the draft when there is something to bill, otherwise the visit's no-charge reason — merged into the
  // completion response (`invoice_id` only when a live invoice stands for the visit).
  onEncounterCompleted: async ({ actor, encounter }) => (await invoiceService.draftOnCompletion(encounter.id, actor)) ?? undefined,
  // A reopened visit that is cancelled keeps no live draft (refresh and issue also refuse a cancelled visit's invoice).
  onEncounterCancelled: async ({ actor, encounter }) => {
    await invoiceService.cancelDraftOfCancelledVisit(encounter.id, actor);
  },
});

/** The seam has no permission field: a board field about money is filled only for a caller who holds Invoices Read. */
const readsInvoices = async (actorId: string) => ((await permissionService.effectivePermissions(actorId)) ?? []).some((p) => p.resource === 'invoices' && p.action === 'read');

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
  load: async (appointments, actor) => ((await readsInvoices(actor.id)) ? byAppointment(appointments, invoiceService.todayInvoices) : new Map()),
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
