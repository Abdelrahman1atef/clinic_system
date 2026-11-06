import { $Enums } from '@prisma/client';

/**
 * 022 research R7 (data-model §State machine): the statuses a user action may start from. Money-driven changes
 * (payment, refund, credit, overdue) go through `statusOf()` in `shared/billing-math.ts`, not through this table.
 */
export type InvoiceAction = 'issue' | 'cancel';

export const INVOICE_TRANSITIONS: Readonly<Record<InvoiceAction, readonly string[]>> = {
  /** Issue freezes a draft (and takes a gap-free number). */
  issue: ['draft'],
  /** Cancel is allowed before any money moved: a draft, or an issued invoice without payments. */
  // Audit FIN-14 (owner decision D2, ZATCA FAQ 032): an issued invoice is never cancelled - a credit note corrects it.
  cancel: ['draft'],
};

export const canTransition = (action: InvoiceAction, from: string): boolean => INVOICE_TRANSITIONS[action].includes(from);

/** What a line may carry from a client (`POST /invoices`, `POST /invoices/:id/items`, `PUT /invoice-items/:id`). */
export const ITEM_FIELDS = ['description', 'quantity', 'unit_price', 'discount', 'line_kind', 'service_id', 'tooth_number', 'vat_exempt'] as const;

/** What a draft's header may change (`PUT /invoices/:id`); 052 (MVP v1.50 §12 rule 16): the route it is billed by. */
export const HEADER_FIELDS = ['due_date', 'notes', 'discount_amount', 'discount_type', 'bill_as'] as const;

/**
 * 052 (MVP v1.50 §12 rules 16, 38): the route an invoice is billed by — `coverage` applies the patient's coverage on the invoice day
 * (rule 16), `cash` bills the patient as cash (no insurer, copay or file discount). *Send insurance bill* / *Send bill* = coverage,
 * *Send cash bill* = cash.
 */
export const BILL_AS = ['coverage', 'cash'] as const;
export type BillAs = (typeof BILL_AS)[number];

/**
 * 052 (MVP v1.50 §12 rule 38): why *Send bill* has nothing to send — every completed service is billed on a plan invoice, the
 * consultation was paid at check-in (rule 29), the follow-up's fee is 0, or the consultation's fee is 0 and nothing else was done.
 * Never stored (the visit's rule-27 reason is set only when it is closed); the 409 names it.
 */
export const NOTHING_TO_SEND_REASONS = ['covered_by_plan', 'paid_at_check_in', 'free_follow_up', 'no_fee', 'treatment_session'] as const;
export type NothingToSendReason = (typeof NOTHING_TO_SEND_REASONS)[number];

export const LINE_KINDS = ['consultation', 'procedure', 'medication', 'other'] as const;
export const DISCOUNT_TYPES = ['fixed', 'percentage'] as const;
export const INVOICE_STATUSES = ['draft', 'issued', 'partially_paid', 'paid', 'overdue', 'cancelled', 'refunded'] as const;

/** Invoice numbers: `INV-YYYY-00001`, restarting each year of the organisation's time zone. */
export const INVOICE_PREFIX = 'INV';

/**
 * Stored descriptions of the lines billing writes itself (the stored text is not translated — the client names a consultation
 * line from the invoice's `encounter.visit_category` and keeps this text as the fallback).
 */
export const CONSULTATION_DESCRIPTION = { new_consultation: 'New consultation', follow_up: 'Follow-up consultation', treatment_session: 'Treatment session', pending_classification: 'Pending classification' } as const;

/** The cancellation reason of a draft whose visit was cancelled after a reopen (review fix 4). */
export const VISIT_CANCELLED_REASON = 'visit cancelled';

/**
 * MVP v1.17 §12 rule 27 (revised 2026-10-08): the cancellation reason of a visit's draft that a re-completion left with nothing to
 * bill — a translation key the client names in its language (the draft never had a number, so none is lost).
 */
export const NOTHING_TO_BILL_REASON = 'invoice.nothing_to_bill';

/** Rule 27: why a completed visit has no invoice. The first two are set by billing on completion; `waived` by a person, with a note. */
export const NO_CHARGE_REASONS = Object.values($Enums.NoChargeReason) as readonly $Enums.NoChargeReason[];
export type NoChargeReason = $Enums.NoChargeReason;
export const SYSTEM_NO_CHARGE_REASONS: readonly NoChargeReason[] = ['free_follow_up', 'covered_by_plan', 'treatment_session'];

/** Rule 27: the billing state of a completed visit — its live invoice first, then a stored reason, otherwise *Not invoiced*. */
export const BILLING_STATES = ['invoiced', 'no_charge', 'not_invoiced'] as const;
export type BillingState = (typeof BILLING_STATES)[number];

/** Rule 27 *Visits to invoice*: the three lists — not invoiced, no charge, and drafts left unissued. */
// Audit CLN-13 (D9): `no_visit` lists the appointments an Owner or Admin closed with no visit (and why) - nothing to invoice, listed so none is lost.
export const VISIT_LIST_STATES = ['not_invoiced', 'no_charge', 'stale_draft', 'no_visit'] as const;
export type VisitListState = (typeof VISIT_LIST_STATES)[number];

/** Rule 27: a visit's draft is *stale* when it was prepared more than this many days ago (organisation time zone). */
export const STALE_DRAFT_DAYS = 2;

/**
 * Rule 27: visits completed before billing existed are never listed as *Not invoiced*. The cut-off is when this database received
 * the billing migration (Prisma's record of it); this is the migration's own time, used when that record cannot be read.
 */
export const BILLING_MIGRATION = '20261006200000_billing';
export const BILLING_MIGRATION_FALLBACK = new Date('2026-10-06T20:00:00.000Z');

/** 022 US6 (rule 13): the plan statuses a plan invoice may be raised from. */
export const BILLABLE_PLAN_STATUSES: readonly string[] = ['accepted', 'in_progress', 'completed'];

/** 022 US7 (rules 19-21): credit notes number as `CN-YYYY-00001`; an invoice takes one only once issued and while it is not closed. */
export const CREDIT_PREFIX = 'CN';
export const CREDITABLE_STATUSES: readonly string[] = ['issued', 'partially_paid', 'overdue', 'paid'];
export const PLAN_SCOPES = ['plan', 'phase', 'items'] as const;
