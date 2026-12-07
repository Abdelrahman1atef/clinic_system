import { AppError, conflict, notFound } from '../../shared/errors';
import * as auditService from '../audit/audit.service';
import { invalidateDashboard } from '../../shared/cache';

import { money } from '../../shared/money';
import { personRef } from '../../shared/person';
import { nextSequenceTx, padSequence } from '../../shared/sequence';
import { isoDate, parseDate } from '../../shared/time';
import * as invoiceRepo from '../invoice/invoice.repository';
import * as invoiceService from '../invoice/invoice.service';
import * as repo from './insurer-payment.repository';
import { INSURER_PAYMENT_PREFIX, RECEIVABLE_STATUSES, ageingBucket } from './insurer-payment.constants';
import { allowedBranchIds, worksIn } from '../branch/branch.service';
import { fromUnits, toUnits } from '../../shared/currency-context';
import { CARE_EPISODE_POLICY_MODE } from '../../config/env';

/**
 * 022 US8 (MVP v1.17 §12 rules 18, 22): what the insurance companies owe (with its ageing) and the payments they make. One payment
 * is allocated across invoices in one transaction: every invoice is locked in id order, its insurer balance checked, an
 * allocation row written and the invoice re-settled, so two payments at once cannot together exceed a balance.
 */

export type Actor = invoiceService.Actor;
/**
 * 050 (MVP v1.48 §20, FR-004): Income Read — `all` = every insurer receivable and payment; `self` = a doctor's (a) (or any
 * narrower custom grant): the receivables of their attributed invoices and no insurer-payment rows. Mapped explicitly by the
 * controller, so a narrower scope never reads as everyone's.
 */
export type Scope = 'all' | 'self';

const moneyOf = (d: { toString(): string }) => money(d.toString());
const fieldError = (field: string, key: string) => new AppError(422, key, [{ field, key }]);
const DAY_MS = 86_400_000;

/**
 * `GET /insurance-companies/:id/receivables`: the issued invoices with an insurer balance other than zero, oldest first. What is owed
 * (above zero) fills the ageing buckets and `total`; a balance below zero is a credit due to the insurer (rule 20: a credit note on a
 * share it had already paid) — summed in `credit_due` as a positive amount, kept out of the ageing; `net` = `total` − `credit_due`.
 */
export const receivables = async (companyId: string, actor: Actor, scope: Scope) => {
  const company = await repo.findCompany(companyId, actor.organization_id);
  if (!company) throw notFound('errors.not_found');
  const [rows, today, currency] = await Promise.all([
    repo.findReceivables(company.id, actor.organization_id, scope === 'all' ? undefined : actor.id, allowedBranchIds()),
    invoiceService.organizationToday(actor.organization_id),
    invoiceRepo.organizationCurrency(actor.organization_id),
  ]);
  const ageing = { d0_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0 };
  let total = 0;
  let creditDue = 0;
  const invoices = rows.map((r) => {
    const age_days = Math.max(0, Math.round((Date.parse(today) - Date.parse(isoDate(r.invoice_date))) / DAY_MS));
    const balance = toUnits(r.insurer_balance.toString());
    if (balance > 0) {
      ageing[ageingBucket(age_days)] += balance;
      total += balance;
    } else {
      creditDue -= balance;
    }
    return {
      id: r.id,
      invoice_number: r.invoice_number,
      invoice_date: isoDate(r.invoice_date),
      due_date: r.due_date ? isoDate(r.due_date) : null,
      status: r.status,
      patient: { ...personRef(r.patient), patient_number: r.patient.patient_number },
      total: moneyOf(r.total),
      insurer_total: moneyOf(r.insurer_total),
      insurer_paid: moneyOf(r.insurer_paid),
      insurer_balance: moneyOf(r.insurer_balance),
      age_days,
    };
  });
  return {
    company,
    invoices,
    ageing: { d0_30: fromUnits(ageing.d0_30), d31_60: fromUnits(ageing.d31_60), d61_90: fromUnits(ageing.d61_90), d90_plus: fromUnits(ageing.d90_plus) },
    total: fromUnits(total),
    credit_due: fromUnits(creditDue),
    net: fromUnits(total - creditDue),
    currency,
  };
};

export const presentInsurerPayment = (p: repo.InsurerPaymentRow) => ({
  id: p.id,
  insurance_company_id: p.insurance_company_id,
  insurance_company: p.insurance_company,
  payment_number: p.payment_number,
  amount: moneyOf(p.amount),
  payment_date: isoDate(p.payment_date),
  method: p.method,
  reference_number: p.reference_number,
  notes: p.notes,
  received_by: p.received_by,
  received_by_user: personRef(p.receiver),
  allocations: p.allocations.map((a) => ({ id: a.id, invoice_id: a.invoice_id, amount: moneyOf(a.amount) })),
  reversed_at: p.reversed_at,
  reversal_reason: p.reversal_reason,
  created_at: p.created_at,
});

export interface InsurerPaymentInput {
  insurance_company_id: string;
  amount: number | string;
  payment_date?: string | null;
  method: 'bank_transfer' | 'cheque' | 'other';
  reference_number?: string | null;
  notes?: string | null;
  allocations?: { invoice_id: string; amount: number | string }[];
}

/**
 * `POST /insurer-payments/:id/reverse` (Invoices Update). Audit C5-17 (owner decision D15): an insurer payment is reversed, never
 * deleted - it needs a reason, its allocations go back to their invoices (the insurer balance rises again, every status is
 * re-settled) and the reversal is audited. A payment is reversed once; reversed money no longer counts in the reports.
 */
export const reverseInsurerPayment = async (id: string, reason: string, actor: Actor, meta: { ip_address?: string | null; user_agent?: string | null } = {}) => {
  const existing = await repo.findPayment(id).catch(() => null);
  // 047 (MVP v1.45 section 6 rule 35): a payment of a branch the member does not work in is not theirs to change.
  if (!existing || existing.organization_id !== actor.organization_id || !worksIn(existing.branch_id)) throw notFound('errors.not_found');
  if (CARE_EPISODE_POLICY_MODE === 'strict' && existing.allocations.length > 0) throw conflict('billing.financial_approval_required');
  const branches = new Set<string>([existing.branch_id]);
  const reversed = await invoiceRepo.transaction(async (tx) => {
    const invoiceIds = (await repo.findAllocations(tx, id)).map((a) => a.invoice_id);
    for (const invoiceId of invoiceIds) {
      const locked = await invoiceRepo.lock(tx, invoiceId, actor.organization_id);
      if (locked) branches.add(locked.branch_id);
    }
    const marked = await repo.markReversed(tx, id, { reversed_at: new Date(), reversed_by: actor.id, reversal_reason: reason.trim() });
    if (marked.count === 0) throw conflict('billing.insurer_payment_reversed');
    for (const invoiceId of invoiceIds) await invoiceService.settle(tx, invoiceId);
    return repo.findPayment(id, tx);
  });
  await Promise.all([...branches].map((branch_id) => invalidateDashboard(actor.organization_id, branch_id)));
  void auditService.record({
    organization_id: actor.organization_id,
    branch_id: reversed.branch_id,
    user_id: actor.id,
    action: 'update',
    entity_type: 'insurer_payment',
    entity_id: id,
    description: auditService.describe('update', 'insurer_payment', id),
    changes: { reversed_at: { before: null, after: reversed.reversed_at }, reversal_reason: { before: null, after: reversed.reversal_reason } },
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });
  return presentInsurerPayment(reversed);
};

/** `POST /insurer-payments`. */
export const createInsurerPayment = async (input: InsurerPaymentInput, actor: Actor) => {
  if (CARE_EPISODE_POLICY_MODE === 'strict' && (input.allocations?.length ?? 0) > 0) throw conflict('billing.financial_approval_required');
  const company = await repo.findCompany(input.insurance_company_id, actor.organization_id);
  if (!company) throw notFound('errors.not_found');
  const allocations = [...(input.allocations ?? [])].sort((a, b) => a.invoice_id.localeCompare(b.invoice_id));
  if (new Set(allocations.map((a) => a.invoice_id)).size !== allocations.length) throw fieldError('allocations', 'validation.invalid_value');
  const amount = toUnits(input.amount);
  if (allocations.reduce((sum, a) => sum + toUnits(a.amount), 0) > amount) throw fieldError('allocations', 'billing.allocation_exceeds');
  const today = await invoiceService.organizationToday(actor.organization_id);

  // 025 (research R7): the payment's branch and every allocated invoice's branch — their dashboards change.
  const branches = new Set<string>([actor.branch_id]);
  const created = await invoiceRepo.transaction(async (tx) => {
    const sequence = await nextSequenceTx(tx, actor.organization_id, 'insurer_payment');
    const payment = await repo.createPayment(tx, {
      organization_id: actor.organization_id,
      branch_id: actor.branch_id,
      insurance_company_id: company.id,
      payment_number: `${INSURER_PAYMENT_PREFIX}-${padSequence(sequence)}`,
      amount: money(input.amount),
      payment_date: parseDate(input.payment_date || today),
      method: input.method,
      reference_number: input.reference_number || null,
      notes: input.notes || null,
      received_by: actor.id,
    });
    for (const allocation of allocations) {
      const locked = await invoiceRepo.lock(tx, allocation.invoice_id, actor.organization_id);
      if (!locked || !RECEIVABLE_STATUSES.includes(locked.status)) throw fieldError('allocations', 'validation.invalid_value');
      const invoice = await invoiceRepo.findPlain(tx, allocation.invoice_id);
      // 047 (MVP v1.45 §6 rule 35): only invoices of the member's branches.
      if (invoice.insurance_company_id !== company.id || !worksIn(invoice.branch_id)) throw fieldError('allocations', 'validation.invalid_value');
      if (toUnits(allocation.amount) > toUnits(invoice.insurer_balance.toString())) throw fieldError('allocations', 'billing.allocation_exceeds');
      await repo.createAllocation(tx, { insurer_payment_id: payment.id, invoice_id: invoice.id, amount: money(allocation.amount) });
      await invoiceService.settle(tx, invoice.id);
      branches.add(invoice.branch_id);
    }
    return repo.findPayment(payment.id, tx);
  });
  await Promise.all([...branches].map((branch_id) => invalidateDashboard(actor.organization_id, branch_id)));
  return presentInsurerPayment(created);
};

export interface ListQuery {
  insurance_company_id?: string;
  from?: string;
  to?: string;
  skip?: number;
  take?: number;
}

/** `GET /insurer-payments` — Income Read; a doctor's (a) scope sees no money movements (050: any scope but `all`). */
export const listInsurerPayments = async (q: ListQuery, actor: Actor, scope: Scope) => {
  const skip = q.skip ?? 0;
  const take = q.take ?? 20;
  if (scope !== 'all') return { items: [], total: 0, skip, take };
  const filters: repo.ListFilters = { organization_id: actor.organization_id, branch_ids: allowedBranchIds(), insurance_company_id: q.insurance_company_id, from: q.from ? parseDate(q.from) : undefined, to: q.to ? parseDate(q.to) : undefined };
  const [rows, total] = await Promise.all([repo.findMany(filters, skip, take), repo.count(filters)]);
  return { items: rows.map(presentInsurerPayment), total, skip, take };
};
