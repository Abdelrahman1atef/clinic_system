/**
 * 022 research R7 (data-model §State machine): the statuses a user action may start from. Money-driven changes
 * (payment, refund, credit, overdue) go through `statusOf()` in `shared/billing-math.ts`, not through this table.
 */
export type InvoiceAction = 'issue' | 'cancel';

export const INVOICE_TRANSITIONS: Readonly<Record<InvoiceAction, readonly string[]>> = {
  /** Issue freezes a draft (and takes a gap-free number). */
  issue: ['draft'],
  /** Cancel is allowed before any money moved: a draft, or an issued invoice without payments. */
  cancel: ['draft', 'issued'],
};

export const canTransition = (action: InvoiceAction, from: string): boolean => INVOICE_TRANSITIONS[action].includes(from);

/** What a line may carry from a client (`POST /invoices`, `POST /invoices/:id/items`, `PUT /invoice-items/:id`). */
export const ITEM_FIELDS = ['description', 'quantity', 'unit_price', 'discount', 'line_kind', 'service_id', 'tooth_number', 'vat_exempt'] as const;

/** What a draft's header may change (`PUT /invoices/:id`). */
export const HEADER_FIELDS = ['due_date', 'notes', 'discount_amount', 'discount_type'] as const;

export const LINE_KINDS = ['consultation', 'procedure', 'medication', 'other'] as const;
export const DISCOUNT_TYPES = ['fixed', 'percentage'] as const;
export const INVOICE_STATUSES = ['draft', 'issued', 'partially_paid', 'paid', 'overdue', 'cancelled', 'refunded'] as const;

/** Invoice numbers: `INV-YYYY-00001`, restarting each year of the organisation's time zone. */
export const INVOICE_PREFIX = 'INV';

/**
 * Stored descriptions of the lines billing writes itself (the stored text is not translated — the client names a consultation
 * line from the invoice's `encounter.visit_category` and keeps this text as the fallback).
 */
export const CONSULTATION_DESCRIPTION = { new_consultation: 'New consultation', follow_up: 'Follow-up consultation' } as const;

/** The cancellation reason of a draft whose visit was cancelled after a reopen (review fix 4). */
export const VISIT_CANCELLED_REASON = 'visit cancelled';

/** 022 US6 (rule 13): the plan statuses a plan invoice may be raised from. */
export const BILLABLE_PLAN_STATUSES: readonly string[] = ['accepted', 'in_progress', 'completed'];

/** 022 US7 (rules 19-21): credit notes number as `CN-YYYY-00001`; an invoice takes one only once issued and while it is not closed. */
export const CREDIT_PREFIX = 'CN';
export const CREDITABLE_STATUSES: readonly string[] = ['issued', 'partially_paid', 'overdue', 'paid'];
export const PLAN_SCOPES = ['plan', 'phase', 'items'] as const;
