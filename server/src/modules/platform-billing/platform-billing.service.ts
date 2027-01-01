import { notFound } from '../../shared/errors';
import { fromHalalas, toHalalas, type Cycle } from '../../shared/subscription-math';
import * as subscriptionService from '../subscription/subscription.service';
import * as operator from '../subscription/subscription.operator';
import * as repo from './platform-billing.repository';
import * as sale from './store-sale.service';
import { storeFor } from '../plan/store.service';

/**
 * 032 (MVP v1.27 §25 part 3, rule B19; contracts/platform-api.md): the console's *Subscriptions and invoices* — lists and
 * details across clinics (bypass reads), and the finance actions, each resolved to its clinic and carried out by the
 * subscription module in that clinic's context.
 */
const PAGE_SIZE = 25;
const money = (value: unknown) => fromHalalas(toHalalas(String(value)));

const pageOf = (page?: number, take?: number) => {
  const size = take ?? PAGE_SIZE;
  return { skip: ((page ?? 1) - 1) * size, take: size };
};

export interface SubscriptionQuery {
  status?: repo.SubscriptionFilters['status'];
  plan?: string;
  cycle?: Cycle;
  method?: 'card' | 'bank_transfer';
  renewal_before?: Date;
  dunning?: boolean;
  q?: string;
  organization_id?: string;
  page?: number;
  take?: number;
}

/**
 * T068-01: `plan` is optional on `subscriptions` - a software or service subscription is not sold as a plan - so the console
 * renders no plan and no MRR for one instead of dereferencing a plan it does not have. A plan subscription always has its
 * plan: the table's CHECK keeps `kind = 'plan'` and `plan_id IS NOT NULL` in step.
 */
const planOfRow = (plan: { id: string; code: string; name: string; name_ar: string } | null) =>
  plan ? { id: plan.id, code: plan.code, name: plan.name, name_ar: plan.name_ar } : null;

const mrrOfRow = (plan: { price_monthly: unknown; price_yearly: unknown } | null, cycle: Cycle, status: string) =>
  plan && (status === 'active' || status === 'past_due') ? subscriptionService.mrrString(plan, cycle) : '0.00';

export const listSubscriptions = async (q: SubscriptionQuery) => {
  const { items, total } = await repo.listSubscriptions({
    status: q.status, plan_id: q.plan, cycle: q.cycle, method: q.method, renewal_before: q.renewal_before, dunning: q.dunning, q: q.q, organization_id: q.organization_id, ...pageOf(q.page, q.take),
  });
  return {
    items: items.map((row) => ({
      id: row.id,
      organization: row.organization,
      plan: planOfRow(row.plan),
      cycle: row.cycle,
      method: row.method,
      status: row.status,
      current_period_end: row.current_period_end,
      cancel_at_period_end: row.cancel_at_period_end,
      past_due_since: row.past_due_since,
      retry_count: row.retry_count,
      next_retry_at: row.next_retry_at,
      hard_declined: row.hard_declined,
      mrr: mrrOfRow(row.plan, row.cycle as Cycle, row.status),
    })),
    total,
  };
};

export const subscriptionDetail = async (id: string) => {
  const sub = await repo.findSubscriptionDetail(id);
  if (!sub) throw notFound('errors.subscription_none');
  const payments = await repo.paymentsOfSubscription(id);
  return {
    ...sub,
    plan: planOfRow(sub.plan),
    mrr: mrrOfRow(sub.plan, sub.cycle as Cycle, sub.status),
    invoices: sub.invoices.map((inv) => ({ ...inv, total: money(inv.total) })),
    payments: payments.map((p) => ({ ...p, amount: money(p.amount), refunded_amount: money(p.refunded_amount) })),
  };
};

export const listInvoices = async (q: repo.InvoiceFilters & { page?: number; take?: number }) => {
  const { items, total } = await repo.listInvoices({ status: q.status, einvoice_status: q.einvoice_status, organization_id: q.organization_id, from: q.from, to: q.to, ...pageOf(q.page, q.take) });
  return { items: items.map((row) => ({ ...row, total: money(row.total), amount_paid: money(row.amount_paid) })), total };
};

export const invoiceDetail = async (id: string) => {
  const invoice = await repo.findInvoiceDetail(id);
  if (!invoice) throw notFound('errors.not_found');
  return {
    ...invoice,
    subtotal: money(invoice.subtotal), vat_amount: money(invoice.vat_amount), total: money(invoice.total), amount_paid: money(invoice.amount_paid),
    einvoice_icv: invoice.einvoice_icv?.toString() ?? null,
    // 079 WP-07 T130-02: the snapshot's amount is a BigInt, which JSON cannot serialise - it goes out as a string, the way the ICV above already does.
    lines: invoice.lines.map((l) => ({ ...l, unit_amount: money(l.unit_amount), amount: money(l.amount), quantity: String(l.quantity),
      charged_amount_minor: l.charged_amount_minor?.toString() ?? null })),
    payments: invoice.payments.map((p) => ({ ...p, amount: money(p.amount), refunded_amount: money(p.refunded_amount) })),
    credit_notes: invoice.credit_notes.map((n) => ({ ...n, subtotal: money(n.subtotal), vat_amount: money(n.vat_amount), total: money(n.total), einvoice_icv: n.einvoice_icv?.toString() ?? null,
      charged_amount_minor: n.charged_amount_minor?.toString() ?? null })),
  };
};

// ---- finance actions (each resolved to its clinic first) -----------------------------------------------------------------

const subscriptionOrg = async (id: string) => {
  const found = await repo.findSubscriptionOrg(id);
  if (!found) throw notFound('errors.subscription_none');
  return found.organization_id;
};
const invoiceOrg = async (id: string) => {
  const found = await repo.findInvoiceOrg(id);
  if (!found) throw notFound('errors.not_found');
  return found.organization_id;
};

export const setBankTransfer = (organization_id: string, input: { plan_id: string; cycle: Cycle }, admin_id: string) => operator.setBankTransfer(organization_id, input, admin_id);

export const changePlan = async (id: string, input: { plan_id: string; cycle: Cycle; effective: 'now' | 'renewal' }, admin_id: string) => {
  const organization_id = await subscriptionOrg(id);
  return { organization_id, result: await operator.changePlan(id, organization_id, input, admin_id) };
};

export const retry = async (id: string) => {
  const organization_id = await subscriptionOrg(id);
  return { organization_id, result: await operator.retryNow(id, organization_id) };
};

export const markPaid = async (id: string, input: { reference: string; received_at?: Date }, admin_id: string) => {
  const organization_id = await invoiceOrg(id);
  return { organization_id, result: await operator.markPaid(id, organization_id, input, admin_id) };
};

export const voidInvoice = async (id: string, reason: string) => {
  const organization_id = await invoiceOrg(id);
  return { organization_id, result: await operator.voidInvoice(id, organization_id, reason) };
};

export const resend = async (id: string) => {
  const organization_id = await invoiceOrg(id);
  return { organization_id, result: await operator.resend(id, organization_id) };
};

export const retryEInvoice = async (id: string) => {
  const organization_id = await invoiceOrg(id);
  return { organization_id, result: await operator.retryEInvoice(id, organization_id) };
};

/** T140-01 for the console: the clinic's store, so the operator selling it sees the same states and the same reasons the clinic does. */
export const store = (id: string) => storeFor(id);

/** T141-01: the assisted sale - one invoice, the collection recorded, one grant per line. */
export const storeSale = async (id: string, input: sale.AssistedSaleInput, admin: sale.SaleActor) => ({
  organization_id: id, result: await sale.assistedSale(id, input, admin),
});

/** T141-01: a refund that names one invoice line and revokes exactly the capability that line bought. */
export const refundLine = async (id: string, input: { reason: string }, admin: sale.SaleActor) => {
  const result = await sale.refundLine(id, input, admin);
  return { organization_id: result.organization_id, result };
};

export const refund = async (id: string, input: { amount: string; reason: string }, admin_id: string) => {
  const found = await repo.findPaymentOrg(id);
  if (!found) throw notFound('errors.not_found');
  return { organization_id: found.organization_id, result: await operator.refund(id, found.organization_id, input, admin_id) };
};
