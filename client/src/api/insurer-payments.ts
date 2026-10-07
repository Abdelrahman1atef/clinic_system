import api from './client';

/** 022 US8 (contracts/endpoints.md *Insurer receivables*): what insurance companies owe, and what they paid. Money as 2-decimal strings. */
export type InsurerPaymentMethod = 'bank_transfer' | 'cheque' | 'other';
export const INSURER_PAYMENT_METHODS: readonly InsurerPaymentMethod[] = ['bank_transfer', 'cheque', 'other'];

export interface ReceivableInvoice {
  id: string;
  invoice_number: string | null;
  invoice_date: string;
  due_date: string | null;
  status: string;
  patient: { id: string; name: string; name_ar: string | null; patient_number: string };
  total: string;
  insurer_total: string;
  insurer_paid: string;
  insurer_balance: string;
  age_days: number;
}

export interface Receivables {
  company: { id: string; name: string; name_ar: string | null };
  invoices: ReceivableInvoice[];
  ageing: { d0_30: string; d31_60: string; d61_90: string; d90_plus: string };
  total: string;
  currency: string;
}

export interface InsurerPayment {
  id: string;
  insurance_company_id: string;
  payment_number: string;
  amount: string;
  payment_date: string;
  method: InsurerPaymentMethod;
  reference_number: string | null;
  notes: string | null;
  allocations: { id: string; invoice_id: string; amount: string }[];
}

export interface InsurerPaymentInput {
  insurance_company_id: string;
  amount: string | number;
  payment_date?: string | null;
  method: InsurerPaymentMethod;
  reference_number?: string | null;
  notes?: string | null;
  allocations: { invoice_id: string; amount: string | number }[];
}

/** Invoices Read: the company's issued invoices with an insurer balance, oldest first, with the ageing buckets. */
export const receivables = async (companyId: string): Promise<Receivables> => (await api.get<Receivables>(`/insurance-companies/${companyId}/receivables`)).data;

/** Invoices Update: one payment allocated across invoices (Σ ≤ amount, each ≤ the invoice's insurer balance). */
export const create = async (input: InsurerPaymentInput): Promise<InsurerPayment> => (await api.post<InsurerPayment>('/insurer-payments', input)).data;
