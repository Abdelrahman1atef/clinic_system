import api from './client';

/** 032 (MVP v1.27 §25 part 3, contracts/clinic-api.md): the Owner's subscription — Subscription Read / Manage. */
export type Cycle = 'monthly' | 'yearly';
export type SubscriptionStatus = 'incomplete' | 'active' | 'past_due' | 'unpaid' | 'canceled';

export interface Amount {
  subtotal: string;
  vat: string;
  total: string;
}

export interface PlanBrief {
  id: string;
  code: string;
  name: string;
  name_ar: string;
}

export interface PlanOption extends PlanBrief {
  monthly: Amount;
  yearly: Amount;
}

export interface SubscriptionInfo {
  id: string;
  status: SubscriptionStatus;
  cycle: Cycle;
  method: 'card' | 'bank_transfer';
  plan: PlanBrief;
  current_period_start: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  scheduled_change: { plan: PlanBrief; cycle: Cycle; effective_at: string | null } | null;
  next_amount: Amount | null;
  past_due_since: string | null;
  grace_ends_at: string | null;
  next_retry_at: string | null;
  hard_declined: boolean;
}

export interface InvoiceRow {
  id: string;
  number: string | null;
  kind: 'subscription' | 'proration' | 'manual';
  issue_date: string | null;
  due_date: string | null;
  total: string;
  status: 'draft' | 'issued' | 'paid' | 'void';
  einvoice_status: 'pending' | 'cleared' | 'reported' | 'rejected' | null;
  downloadable: boolean;
}

export interface SubscriptionOverview {
  subscription: SubscriptionInfo | null;
  organization: { status: string; status_cause: string; trial_ends_at: string | null; trial_days_left: number | null };
  payment_method: { brand: string; last4: string; exp_month: number; exp_year: number; saved_at: string } | null;
  plans: PlanOption[];
  open_invoice: { id: string; number: string | null; total: string; due_date: string | null } | null;
  invoices: InvoiceRow[];
  gateway: string;
}

export interface CheckoutStart {
  checkout_url: string;
  payment_id?: string;
}

export interface ChangePreview {
  kind: 'upgrade' | 'downgrade' | 'cycle' | 'none';
  effective: 'now' | 'renewal' | null;
  amount_due: Amount | null;
  over_limits: { limit: string; allowed: number; used: number }[];
}

export interface PaymentStatus {
  status: 'pending' | 'succeeded' | 'failed' | 'canceled' | 'refunded' | 'partially_refunded';
  decline_kind: 'soft' | 'hard' | null;
}

/** A seller or buyer snapshot on a tax invoice. */
export interface Party {
  name: string;
  name_ar: string | null;
  vat_number: string | null;
  cr_number?: string | null;
  address: string | null;
  city: string | null;
  country: string | null;
}

/** The tax invoice behind the PDF (rule B18). */
export interface PlatformInvoice {
  id: string;
  number: string | null;
  kind: InvoiceRow['kind'];
  status: InvoiceRow['status'];
  issue_date: string | null;
  due_date: string | null;
  period_start: string | null;
  period_end: string | null;
  seller: Party;
  buyer: Party;
  lines: { description: string; description_ar: string; quantity: string; unit_amount: string; amount: string }[];
  subtotal: string;
  vat_rate: string;
  vat_amount: string;
  total: string;
  amount_paid: string;
  currency: string;
  paid_at: string | null;
  einvoice: {
    type: 'standard' | 'simplified' | null;
    status: InvoiceRow['einvoice_status'];
    uuid: string | null;
    icv: string | null;
    qr: string | null;
    /** 044 (rule B18, audit FIN-03): issued through the sandbox provider — printed as a test document. */
    sandbox?: boolean;
  };
  credit_notes: { id: string; number: string; total: string; reason: string; created_at: string }[];
}

type Choice = { plan_id: string; cycle: Cycle };

export const get = async (): Promise<SubscriptionOverview> => (await api.get<SubscriptionOverview>('/subscription')).data;
export const checkout = async (choice: Choice): Promise<CheckoutStart> => (await api.post<CheckoutStart>('/subscription/checkout', choice)).data;
export const pay = async (): Promise<CheckoutStart> => (await api.post<CheckoutStart>('/subscription/pay')).data;
export const paymentStatus = async (id: string): Promise<PaymentStatus> => (await api.get<PaymentStatus>(`/subscription/payments/${id}`)).data;
export const previewChange = async (choice: Choice): Promise<ChangePreview> => (await api.post<ChangePreview>('/subscription/preview-change', choice)).data;
export const change = async (choice: Choice): Promise<SubscriptionOverview> => (await api.post<SubscriptionOverview>('/subscription/change', choice)).data;
export const unschedule = async (): Promise<SubscriptionOverview> => (await api.delete<SubscriptionOverview>('/subscription/scheduled-change')).data;
export const cancel = async (): Promise<SubscriptionOverview> => (await api.post<SubscriptionOverview>('/subscription/cancel')).data;
export const resume = async (): Promise<SubscriptionOverview> => (await api.post<SubscriptionOverview>('/subscription/resume')).data;
export const cardSetup = async (): Promise<CheckoutStart> => (await api.post<CheckoutStart>('/subscription/card')).data;
export const invoice = async (id: string): Promise<PlatformInvoice> => (await api.get<PlatformInvoice>(`/subscription/invoices/${id}`)).data;
