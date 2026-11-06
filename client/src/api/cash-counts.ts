import api from './client';

/**
 * v1.63.13 (MVP §12 rule 47): the cash count - a cashier's expected cash since their last count, the count itself (counted amount, handed over,
 * float left, difference), its review and its void. Money arrives as strings in the clinic currency's digits, or null where a baseline has none.
 */
export interface CashPerson {
  id: string;
  name: string;
  name_ar: string | null;
}

export interface CashBranch {
  id: string;
  name: string | null;
  name_ar: string | null;
}

export type CashCountState = 'baseline' | 'balanced' | 'open' | 'reviewed' | 'voided';
export type CashResolution = 'explained' | 'accepted';
export const RESOLUTIONS: readonly CashResolution[] = ['explained', 'accepted'];

/** `GET /billing/cash-position` - a baseline (no live count yet) has no opening, received, refunded or expected amount. */
export interface CashPosition {
  branch: CashBranch;
  cashier: CashPerson & { employee_number: string | null };
  currency: string;
  previous_count_id: string | null;
  period_from: string | null;
  baseline: boolean;
  opening_amount: string | null;
  cash_received: string | null;
  cash_refunded: string | null;
  expected_amount: string | null;
  non_cash: { method: string; received: string; refunded: string; net: string }[];
}

export interface CashCount {
  id: string;
  branch: CashBranch;
  cashier: CashPerson;
  counted_by: CashPerson;
  counted_at: string;
  period_from: string | null;
  is_baseline: boolean;
  state: CashCountState;
  opening_amount: string | null;
  cash_received: string | null;
  cash_refunded: string | null;
  expected_amount: string | null;
  counted_amount: string;
  handed_over_amount: string;
  float_amount: string;
  /** Negative = shortage, positive = surplus, null on a baseline. */
  difference: string | null;
  note: string | null;
  resolution: { resolution: CashResolution; note: string; resolved_by: CashPerson | null; resolved_at: string } | null;
  voided: { voided_at: string; voided_by: CashPerson | null; reason: string } | null;
  created_at: string;
}

export interface CashCountQuery {
  cashier_id?: string;
  branch_id?: string;
  from?: string;
  to?: string;
  open?: boolean;
  skip?: number;
  take?: number;
}

export interface CashCountPage {
  items: CashCount[];
  total: number;
  skip: number;
  take: number;
}

export interface CashCountInput {
  cashier_id: string;
  branch_id: string;
  counted_amount: string;
  handed_over_amount: string;
  note?: string;
}

const clean = (q: object) => Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== '' && v !== null && v !== false));

/** What the result of a count reads as: nothing to compare (baseline), balanced, a shortage or a surplus. */
export type CountResult = 'baseline' | 'balanced' | 'shortage' | 'surplus';

/** The result from the signed difference - the server's sign convention (negative = shortage). */
export const resultOf = (count: Pick<CashCount, 'is_baseline' | 'difference'>): CountResult => {
  if (count.is_baseline || count.difference === null) return 'baseline';
  const d = Number(count.difference);
  return d < 0 ? 'shortage' : d > 0 ? 'surplus' : 'balanced';
};

export const cashCountsApi = {
  position: async (query: { cashier_id?: string; branch_id?: string } = {}): Promise<CashPosition> =>
    (await api.get<CashPosition>('/billing/cash-position', { params: clean(query) })).data,
  list: async (query: CashCountQuery = {}): Promise<CashCountPage> => (await api.get<CashCountPage>('/cash-counts', { params: clean(query) })).data,
  get: async (id: string): Promise<CashCount> => (await api.get<CashCount>(`/cash-counts/${id}`)).data,
  count: async (input: CashCountInput): Promise<CashCount> => (await api.post<CashCount>('/cash-counts', input)).data,
  review: async (id: string, input: { resolution: CashResolution; note: string }): Promise<CashCount> =>
    (await api.post<CashCount>(`/cash-counts/${id}/review`, input)).data,
  void: async (id: string, reason: string): Promise<CashCount> => (await api.post<CashCount>(`/cash-counts/${id}/void`, { reason })).data,
};
