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
  /** Below zero = a credit due to the insurer (MVP §12 rule 20: a credit note on a share it had already paid); takes no allocation. */
  insurer_balance: string;
  age_days: number;
}

export interface Receivables {
  company: { id: string; name: string; name_ar: string | null };
  /** Every issued invoice of the company whose insurer balance is not zero, oldest first — owed and credit rows. */
  invoices: ReceivableInvoice[];
  /** What is owed only (credit rows are left out). */
  ageing: { d0_30: string; d31_60: string; d61_90: string; d90_plus: string };
  /** Total owed: the positive insurer balances. */
  total: string;
  /** Total credit due to the insurer, as a positive amount. */
  credit_due: string;
  /** `total` − `credit_due`; below zero when the clinic owes the insurer more than it is owed. */
  net: string;
  currency: string;
}

/** The rows that can take an allocation: an insurer balance above zero. */
export const owedRows = (invoices: ReceivableInvoice[]): ReceivableInvoice[] => invoices.filter((i) => Number(i.insurer_balance) > 0);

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

/** Invoices Read: the company's issued invoices with an insurer balance (owed or credit due), oldest first, with the ageing buckets. */
export const receivables = async (companyId: string): Promise<Receivables> => (await api.get<Receivables>(`/insurance-companies/${companyId}/receivables`)).data;

/** Invoices Update: one payment allocated across invoices (Σ ≤ amount, each ≤ the invoice's insurer balance). */
export const create = async (input: InsurerPaymentInput): Promise<InsurerPayment> => (await api.post<InsurerPayment>('/insurer-payments', input)).data;
