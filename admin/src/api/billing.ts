import api from './client';

/** 032 (MVP v1.27 §25 part 3, contracts/platform-api.md): subscriptions, platform invoices, payments and revenue. */
export type SubscriptionStatus = 'incomplete' | 'active' | 'past_due' | 'unpaid' | 'canceled';
export type Cycle = 'monthly' | 'yearly';
export type BillingMethod = 'card' | 'bank_transfer';
export type InvoiceStatus = 'draft' | 'issued' | 'paid' | 'void';
export type EInvoiceStatus = 'pending' | 'cleared' | 'reported' | 'rejected';

export const SUBSCRIPTION_STATUSES: SubscriptionStatus[] = ['incomplete', 'active', 'past_due', 'unpaid', 'canceled'];
export const INVOICE_STATUSES: InvoiceStatus[] = ['issued', 'paid', 'void'];
export const EINVOICE_STATUSES: EInvoiceStatus[] = ['pending', 'cleared', 'reported', 'rejected'];

interface PlanRef {
  id: string;
  code: string;
  name: string;
  name_ar: string;
}

interface OrgRef {
  id: string;
  name: string;
  name_ar: string | null;
}

export interface SubscriptionRow {
  id: string;
  organization: OrgRef & { status?: string };
  plan: PlanRef;
  cycle: Cycle;
  method: BillingMethod;
  status: SubscriptionStatus;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  past_due_since: string | null;
  retry_count: number;
  next_retry_at: string | null;
  hard_declined: boolean;
  mrr: string;
}

export interface SubscriptionEvent {
  id: string;
  kind: string;
  from_status: SubscriptionStatus | null;
  to_status: SubscriptionStatus | null;
  actor: 'system' | 'owner' | 'operator';
  data: Record<string, unknown>;
  created_at: string;
}

export interface PaymentRow {
  id: string;
  invoice_id: string;
  amount: string;
  method: BillingMethod;
  status: 'pending' | 'succeeded' | 'failed' | 'refunded' | 'partially_refunded' | 'canceled';
  provider: string | null;
  attempt: number;
  decline_code: string | null;
  decline_kind: 'soft' | 'hard' | null;
  transfer_reference: string | null;
  refunded_amount: string;
  received_at: string | null;
  created_at: string;
}

export interface SubscriptionDetail extends SubscriptionRow {
  current_period_start: string | null;
  scheduled_plan: PlanRef | null;
  scheduled_cycle: Cycle | null;
  canceled_at: string | null;
  first_paid_at: string | null;
  payment_method: { brand: string; last4: string; exp_month: number; exp_year: number } | null;
  events: SubscriptionEvent[];
  invoices: { id: string; number: string | null; kind: string; status: InvoiceStatus; total: string; issue_date: string | null; due_date: string | null; einvoice_status: EInvoiceStatus | null }[];
  payments: PaymentRow[];
}

export interface InvoiceRow {
  id: string;
  number: string | null;
  kind: 'subscription' | 'proration' | 'manual';
  status: InvoiceStatus;
  issue_date: string | null;
  due_date: string | null;
  total: string;
  amount_paid: string;
  einvoice_type: 'standard' | 'simplified' | null;
  einvoice_status: EInvoiceStatus | null;
  einvoice_message: string | null;
  subscription_id: string | null;
  organization: OrgRef;
}

export interface InvoiceDetail extends Omit<InvoiceRow, 'organization'> {
  organization: OrgRef;
  organization_id: string;
  period_start: string | null;
  period_end: string | null;
  subtotal: string;
  vat_rate: string;
  vat_amount: string;
  paid_at: string | null;
  void_reason: string | null;
  seller: Record<string, unknown>;
  buyer: Record<string, unknown>;
  einvoice_uuid: string | null;
  einvoice_icv: string | null;
  lines: { id: string; description: string; description_ar: string; quantity: string; unit_amount: string; amount: string }[];
  payments: PaymentRow[];
  credit_notes: { id: string; number: string; total: string; reason: string; einvoice_status: EInvoiceStatus | null; created_at: string }[];
}

export interface Page<T> {
  items: T[];
  total: number;
}

export interface SubscriptionQuery {
  status?: SubscriptionStatus | '';
  method?: BillingMethod | '';
  dunning?: boolean;
  q?: string;
  organization_id?: string;
  page?: number;
}

export interface InvoiceQuery {
  status?: InvoiceStatus | '';
  einvoice_status?: EInvoiceStatus | '';
  organization_id?: string;
  page?: number;
}

export const PAGE_SIZE = 25;

const clean = (query: object) => Object.fromEntries(Object.entries(query).filter(([, v]) => v !== '' && v !== undefined && v !== false));

export const subscriptions = async (query: SubscriptionQuery): Promise<Page<SubscriptionRow>> => (await api.get<Page<SubscriptionRow>>('/subscriptions', { params: clean(query) })).data;
export const subscription = async (id: string): Promise<SubscriptionDetail> => (await api.get<SubscriptionDetail>(`/subscriptions/${id}`)).data;
export const changePlan = async (id: string, body: { plan_id: string; cycle: Cycle; effective: 'now' | 'renewal'; reason: string }) =>
  (await api.post<{ applied: 'now' | 'renewal' }>(`/subscriptions/${id}/change-plan`, body)).data;
export const retry = async (id: string, reason: string) => (await api.post<{ outcome: string }>(`/subscriptions/${id}/retry`, { reason })).data;
export const setBankTransfer = async (organizationId: string, body: { plan_id: string; cycle: Cycle; reason: string }) =>
  (await api.put<{ subscription_id: string; invoice_id: string | null }>(`/tenants/${organizationId}/subscription`, { ...body, method: 'bank_transfer' })).data;

export const invoices = async (query: InvoiceQuery): Promise<Page<InvoiceRow>> => (await api.get<Page<InvoiceRow>>('/platform-invoices', { params: clean(query) })).data;
export const invoice = async (id: string): Promise<InvoiceDetail> => (await api.get<InvoiceDetail>(`/platform-invoices/${id}`)).data;
export const markPaid = async (id: string, body: { reference: string; reason: string }) => (await api.post<{ payment_id: string }>(`/platform-invoices/${id}/mark-paid`, body)).data;
export const voidInvoice = async (id: string, reason: string) => (await api.post(`/platform-invoices/${id}/void`, { reason })).data;
export const resend = async (id: string, reason: string) => (await api.post<{ sent: boolean }>(`/platform-invoices/${id}/resend`, { reason })).data;
export const retryEInvoice = async (id: string, reason: string) => (await api.post(`/platform-invoices/${id}/einvoice-retry`, { reason })).data;
export const refund = async (paymentId: string, body: { amount: string; reason: string }) =>
  (await api.post<{ credit_note_id: string; number: string; refunded: string }>(`/platform-payments/${paymentId}/refund`, body)).data;

// ---- revenue (US7) -------------------------------------------------------------------------------------------------------

export interface RevenueMonth {
  month: string;
  mrr: string;
  arr: string;
  arpa: string;
  paying: number;
  new: string;
  expansion: string;
  contraction: string;
  churn: string;
  reactivation: string;
  net_new: string;
  logo_churn: number | null;
  revenue_churn: number | null;
  trials_ended: number;
  trials_converted: number;
  trial_conversion: number | null;
  invoiced: string;
}

export interface RevenueReport {
  months: RevenueMonth[];
  by_plan: { plan: PlanRef; mrr: string; paying: number }[];
}

export const revenue = async (query: { from?: string; to?: string; plan?: string }): Promise<RevenueReport> => (await api.get<RevenueReport>('/revenue', { params: clean(query) })).data;
export const revenueCsv = async (query: { from?: string; to?: string; plan?: string }): Promise<Blob> =>
  (await api.get<Blob>('/revenue/export', { params: clean(query), responseType: 'blob' })).data;
