/**
 * 022 research R4, R11: where billing reacts to other modules, registered on import (`invoice.routes.ts`):
 * - `onEncounterCompleted`: the visit's draft invoice, whose id joins the completion response;
 * - `onEncounterCancelled`: a cancelled (reopened) visit's draft is cancelled with the reason `visit cancelled`;
 * - `beforeProcedureSave` (R8, §21 Billing 5): cancelling a procedure that is billed on an issued invoice goes through with the
 *   warning `billing.credit_note_suggested`, so the visit can offer a credit note;
 * - the hub summary's `balance` (US5: billed, paid, credits, outstanding, insurer pending);
 * - the Today board's `invoice` card field: `{ id, status, patient_balance }` of the visit's live invoice, filled only
 *   for a caller who holds Invoices Read (the seam has no permission field, so the check lives here).
 */
import { registerClinicalHooks } from '../../shared/clinical-hooks';
import { registerSummarySource } from '../patient/patient.summary';
import { registerTodayCardField } from '../appointment/appointment.today';
import * as permissionService from '../permission/permission.service';
import * as invoiceService from './invoice.service';

registerClinicalHooks({
  beforeProcedureSave: async ({ existingProcedure, status }) => {
    if (status !== 'cancelled' || !existingProcedure || existingProcedure.status === 'cancelled') return;
    const line = await invoiceService.issuedLineOfProcedure(existingProcedure.id);
    return line ? { warnings: ['billing.credit_note_suggested'] } : undefined;
  },
  onEncounterCompleted: async ({ actor, encounter }) => {
    const invoice_id = await invoiceService.draftOnCompletion(encounter.id, actor);
    return invoice_id ? { invoice_id } : undefined;
  },
  // A reopened visit that is cancelled keeps no live draft (refresh and issue also refuse a cancelled visit's invoice).
  onEncounterCancelled: async ({ actor, encounter }) => {
    await invoiceService.cancelDraftOfCancelledVisit(encounter.id, actor);
  },
});

registerTodayCardField({
  key: 'invoice',
  fallback: null,
  load: async (appointments, actor) => {
    const held = (await permissionService.effectivePermissions(actor.id)) ?? [];
    if (!held.some((p) => p.resource === 'invoices' && p.action === 'read')) return new Map();
    const encounterIds = appointments.map((a) => a.encounter_id).filter((id): id is string => !!id);
    if (encounterIds.length === 0) return new Map();
    const byEncounter = await invoiceService.todayInvoices(encounterIds);
    const values = new Map<string, unknown>();
    for (const a of appointments) {
      const invoice = a.encounter_id ? byEncounter.get(a.encounter_id) : undefined;
      if (invoice) values.set(a.id, invoice);
    }
    return values;
  },
});

// The hub's header chip and Overview card: a doctor's summary scope sees the same totals (no payment rows).
registerSummarySource({
  key: 'balance',
  permission: 'invoices:read',
  load: (patientId, organizationId) => invoiceService.patientBalance(patientId, organizationId),
});
