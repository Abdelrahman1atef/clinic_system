import api from './client';

/** 022 US9-US10 (contracts/endpoints.md *Billing*): the daily cash summary and a provider's income. Money as 2-decimal strings. */
export interface PersonRef {
  id: string;
  name: string;
  name_ar: string | null;
}

export interface CashRow {
  id: string;
  payment_number: string;
  kind: 'payment' | 'refund';
  amount: string;
  payment_method: string;
  reference_number: string | null;
  refund_reason: string | null;
  invoice: { id: string; invoice_number: string | null };
  patient: PersonRef & { patient_number: string };
  receiver: PersonRef;
}

export interface CashFigures {
  received: string;
  refunded: string;
  net: string;
}

export interface CashSummary {
  date: string;
  branch_id: string;
  currency: string;
  by_method: (CashFigures & { method: string })[];
  by_receiver: (CashFigures & { receiver: PersonRef })[];
  payments: CashRow[];
  refunds: CashRow[];
  total_received: string;
  total_refunded: string;
  net: string;
}

export interface ProviderIncome {
  /** Null when a reader of anyone's income has not chosen a provider yet (and is not one). */
  provider: PersonRef | null;
  /** Who can be chosen; empty for a doctor, who reads only their own. */
  providers: PersonRef[];
  from: string;
  to: string;
  currency: string | null;
  billed: string;
  collected: string;
  by_day: { date: string; billed: string; collected: string }[];
  /** `visit_category` is set on the consultation rows (no service): the row is named in the interface language from it. */
  by_service: { description: string; quantity: number; amount: string; visit_category?: 'new_consultation' | 'follow_up' | null }[];
}

/** Payments Read: the day's payments by method and receiver, refunds apart. */
export const cashSummary = async (params: { date?: string; branch_id?: string } = {}): Promise<CashSummary> =>
  (await api.get<CashSummary>('/billing/cash-summary', { params })).data;

/** Invoices Read: billed by issue date, collected by payment date. A doctor always reads their own. */
export const providerIncome = async (params: { provider_id?: string; from?: string; to?: string } = {}): Promise<ProviderIncome> =>
  (await api.get<ProviderIncome>('/billing/provider-income', { params })).data;
