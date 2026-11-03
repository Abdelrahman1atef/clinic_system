import { AppError, conflict, notFound } from '../../shared/errors';
import { invalidateDashboard } from '../../shared/cache';

import { nextSequenceTx, padSequence } from '../../shared/sequence';
import * as repo from './invoice.repository';
import { runBeforeIssue, runOnIssued } from '../../shared/einvoice-hooks';
import * as invoiceService from './invoice.service';
import { CREDITABLE_STATUSES, CREDIT_PREFIX } from './invoice.constants';
import { worksIn } from '../branch/branch.service';
import { fromUnits, toUnits } from '../../shared/currency-context';
import * as auditService from '../audit/audit.service';

/**
 * 022 US7 (MVP v1.17 §12 rules 19-21, §21 Billing 5): credit notes. A note lowers what the patient and / or the insurer owe
 * on an issued invoice — either for one billed procedure (the line's amounts) or by explicit amounts per share, each capped at
 * what remains of that share. The invoice is locked, and its balances and status re-settled in the same transaction.
 */

const fieldError = (field: string, key: string) => new AppError(422, key, [{ field, key }]);

export interface CreditNoteInput {
  reason: string;
  procedure_id?: string | null;
  patient_amount?: number | string | null;
  insurer_amount?: number | string | null;
}

/** round-half-up of a x b / d in integer cents (non-negative); 0 when there is nothing to divide by. */
const scale = (a: number, b: number, d: number): number => (d > 0 ? Math.floor((2 * a * b + d) / (2 * d)) : 0);

const cents = (d: { toString(): string }) => toUnits(d.toString());

/**
 * What an issued invoice charged per share, from its frozen totals and lines (review fixes 3, 6): the patient's tax after the
 * invoice discount, the discounted patient share, the sum of the lines' patient shares, and the insurer's tax.
 */
const chargedOf = (invoice: repo.InvoiceRow, items: repo.InvoiceItemRow[]) => {
  const insurerTax = items.reduce((sum, i) => sum + cents(i.insurer_tax), 0);
  const patientTax = cents(invoice.tax_amount) - insurerTax;
  return {
    insurerTax,
    patientTax,
    /** The patient shares of the lines, before the invoice discount. */
    patientShares: items.reduce((sum, i) => sum + cents(i.patient_share), 0),
    /** The same after the invoice discount (`patient_total` less its tax). */
    discountedShare: cents(invoice.patient_total) - patientTax,
  };
};

/** `POST /invoices/:id/credit-notes`. */
export const createCreditNote = async (invoiceId: string, input: CreditNoteInput, actor: invoiceService.Actor) => {
  const today = await invoiceService.organizationToday(actor.organization_id);
  const result = await repo.transaction(async (tx) => {
    const locked = await repo.lock(tx, invoiceId, actor.organization_id);
    // 047 (MVP v1.45 §6 rule 35): money of a branch the member does not work in is not theirs to change.
    if (locked && !worksIn(locked.branch_id)) throw notFound('billing.invoice_not_found');
    if (!locked) throw notFound('billing.invoice_not_found');
    if (!CREDITABLE_STATUSES.includes(locked.status)) throw conflict('billing.credit_not_allowed');
    const invoice = await repo.findPlain(tx, invoiceId);
    // 063: the certificate gate before anything is written (the credit note's own document is made after it exists, below).
    await runBeforeIssue({ tx, organization_id: actor.organization_id, actor_id: actor.id, branch_id: locked.branch_id, kind: 'credit_note', record_id: invoiceId, issued_at: new Date() });
    const remainingPatient = cents(invoice.patient_total) - cents(invoice.credit_patient);
    const remainingInsurer = cents(invoice.insurer_total) - cents(invoice.credit_insurer);
    const charged = chargedOf(invoice, await repo.findItems(tx, invoiceId));

    let patient = 0;
    let insurer = 0;
    let patientTax = 0;
    let insurerTax = 0;
    let procedureId: string | null = null;
    if (input.procedure_id) {
      const item = await repo.findItemByProcedure(tx, invoiceId, input.procedure_id);
      if (!item) throw fieldError('procedure_id', 'validation.invalid_value');
      if ((await repo.findCreditNotes(invoiceId, tx)).some((c) => c.procedure_id === input.procedure_id)) throw conflict('billing.credit_already_issued');
      procedureId = input.procedure_id;
      // What the line added to patient_total: its share and tax scaled by the invoice discount, as the totals were (rule 15).
      patientTax = scale(cents(item.patient_tax), charged.discountedShare, charged.patientShares);
      const patientShare = scale(cents(item.patient_share), charged.discountedShare, charged.patientShares);
      insurerTax = cents(item.insurer_tax);
      // Never more than what remains of the share (earlier credit notes may have lowered it).
      patient = Math.min(patientShare + patientTax, remainingPatient);
      insurer = Math.min(cents(item.insurer_share) + insurerTax, remainingInsurer);
    } else {
      patient = input.patient_amount ? toUnits(input.patient_amount) : 0;
      insurer = input.insurer_amount ? toUnits(input.insurer_amount) : 0;
      if (patient <= 0 && insurer <= 0) throw fieldError('patient_amount', 'validation.required');
      // The tax inside an amount is the share's own ratio of tax to total — 0 when the invoice charged none (exempt lines, citizens).
      patientTax = scale(patient, charged.patientTax, cents(invoice.patient_total));
      insurerTax = scale(insurer, charged.insurerTax, cents(invoice.insurer_total));
    }
    // Audit C5-21: a credit note for a line that was worth nothing would consume a number for no money.
    if (patient <= 0 && insurer <= 0) throw fieldError(input.procedure_id ? 'procedure_id' : 'patient_amount', 'billing.credit_nothing');
    if (patient > remainingPatient) throw fieldError('patient_amount', 'billing.credit_exceeds');
    if (insurer > remainingInsurer) throw fieldError('insurer_amount', 'billing.credit_exceeds');

    const year = today.slice(0, 4);
    const sequence = await nextSequenceTx(tx, actor.organization_id, `credit_note:${year}`);
    const created = await repo.createCreditNote(tx, {
      organization_id: actor.organization_id,
      invoice_id: invoiceId,
      credit_number: `${CREDIT_PREFIX}-${year}-${padSequence(sequence)}`,
      reason: input.reason,
      procedure_id: procedureId,
      patient_amount: fromUnits(patient),
      insurer_amount: fromUnits(insurer),
      patient_tax: fromUnits(Math.min(patientTax, patient)),
      insurer_tax: fromUnits(Math.min(insurerTax, insurer)),
      created_by: actor.id,
    });
    await repo.updateInvoice(tx, invoiceId, {
      credit_patient: fromUnits(toUnits(invoice.credit_patient.toString()) + patient),
      credit_insurer: fromUnits(toUnits(invoice.credit_insurer.toString()) + insurer),
    });
    await invoiceService.settle(tx, invoiceId);
    // 063: LAST in the transaction - the credit note's e-invoice document (a Phase 1 credit note when its invoice has no signed document).
    const einvoice = await runOnIssued({ tx, organization_id: actor.organization_id, actor_id: actor.id, branch_id: locked.branch_id, kind: 'credit_note', record_id: created.id, issued_at: new Date() });
    if (einvoice.mode !== 'none') await repo.setCreditNoteEInvoiceMode(tx, created.id, einvoice.mode);
    return { created, after: await repo.findPlain(tx, invoiceId) };
  });
  // 025 (research R7, FR-032): the branch's dashboard shows the credit note at its next read.
  await invalidateDashboard(actor.organization_id, result.after.branch_id);
  return {
    ...invoiceService.presentCreditNote(result.created),
    invoice: { id: invoiceId, status: result.after.status, patient_balance: invoiceService.moneyString(result.after.patient_balance), insurer_balance: invoiceService.moneyString(result.after.insurer_balance) },
  };
};

/**
 * 063 (spec US3, FR-020; MVP v1.63 §12 rule 43): `POST /invoices/:id/credit-and-reissue` - the way out of a wrong or ZATCA-refused invoice. An issued invoice is never
 * cancelled (D2), so this credits all that remains of it and makes a new draft with the same lines for the same patient. The credit note and the draft are two
 * steps, each complete on its own: if the draft cannot be made the credit note stands and the answer says so (the Owner makes a new invoice by hand).
 */
export const creditAndReissue = async (invoiceId: string, input: { reason: string }, actor: invoiceService.Actor, meta: invoiceService.RequestMeta) => {
  const invoice = await invoiceService.getInvoice(invoiceId, actor, 'all');
  const remaining = (total: string, credited: string) => Math.max(toUnits(total) - toUnits(credited), 0);
  const patient = remaining(invoice.patient_total, invoice.credit_patient);
  const insurer = remaining(invoice.insurer_total, invoice.credit_insurer);
  if (patient <= 0 && insurer <= 0) throw conflict('billing.credit_nothing');
  const credit = await createCreditNote(invoiceId, { reason: input.reason, patient_amount: patient > 0 ? fromUnits(patient) : null, insurer_amount: insurer > 0 ? fromUnits(insurer) : null }, actor);
  let reissued: Awaited<ReturnType<typeof invoiceService.createManual>> | null = null;
  try {
    reissued = await invoiceService.createManual(
      {
        patient_id: invoice.patient.id,
        notes: invoice.notes ?? null,
        items: invoice.items.map((i) => ({
          description: i.description,
          quantity: i.quantity,
          unit_price: i.unit_price,
          discount: i.discount,
          line_kind: i.line_kind,
          service_id: i.service_id,
          tooth_number: i.tooth_number,
          vat_exempt: i.vat_exempt,
        })),
      },
      actor
    );
  } catch {
    reissued = null;
  }
  await auditService.record({
    organization_id: actor.organization_id,
    branch_id: actor.branch_id,
    user_id: actor.id,
    action: 'create',
    entity_type: 'invoice',
    entity_id: invoiceId,
    description: `invoice.credit_and_reissue:${invoice.invoice_number ?? invoiceId}`,
    changes: { credit_note: { before: null, after: credit.credit_number }, reissued_draft: { before: null, after: reissued?.id ?? null }, reason: { before: null, after: input.reason } },
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });
  return { credit_note: credit, draft: reissued };
};

/** `GET /invoices/:id/credit-notes` — a doctor's summary scope sees none (and only their own visits' invoices exist for them). */
export const listCreditNotes = async (invoiceId: string, actor: invoiceService.Actor, scope: invoiceService.Scope) => {
  const invoice = await invoiceService.getInvoice(invoiceId, actor, scope);
  return { items: invoice.credit_notes, total: invoice.credit_notes.length };
};
