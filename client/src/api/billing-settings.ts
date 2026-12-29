import api from './client';

export interface ProviderFees {
  id: string;
  first_name: string;
  last_name: string;
  first_name_ar: string | null;
  last_name_ar: string | null;
  /** `null` = the organisation default applies. */
  new_consultation_fee: string | null;
  follow_up_fee: string | null;
}

/** 039 (MVP v1.35 §12 rule 33): how much of the check-in invoice admits the patient to the waiting room. */
export type CheckinPaymentRule = 'full_share' | 'any_amount';

/** 022 (MVP v1.17 §12 rule 12): money and the VAT rate arrive as 2-decimal strings. */
export interface BillingSettings {
  vat_rate: string;
  vat_exempt_citizens: boolean;
  /** 049 (MVP v1.47 §5 SR2): `null` = not chosen yet; "0.00" = free, chosen on purpose. */
  default_new_consultation_fee: string | null;
  default_follow_up_fee: string | null;
  /** Owner decision 2026-12-29: the clinic's price for each numbered follow-up in its window (`sequence` 1 = the first). A number
   * with no row takes `default_follow_up_fee`, so an empty list is a clinic that charges one fee for all of them. */
  follow_up_fees: { sequence: number; amount: string | null }[];
  /** 049 (§5 SR3): the first save of these settings — `null` until then (no invoice can be issued before). */
  billing_confirmed_at?: string | null;
  payment_terms_days: number;
  /** 037 (MVP v1.33 §12 rule 30): the largest invoice-level discount in percent (`null` = no cap). */
  max_discount_pct: string | null;
  /** 039 (MVP v1.35 §12 rule 33): the consultation is paid before the waiting room (on by default)… */
  checkin_payment_required: boolean;
  /** …in full (the patient share) or by any payment. */
  checkin_payment_rule: CheckinPaymentRule;
  currency: string;
  /** MVP v1.37 §12 rule 34: true once the clinic has an issued invoice or a payment — the currency can no longer change. */
  currency_locked?: boolean;
  tax_id: string | null;
  /** The caller's branch country (the citizen exemption compares with it). */
  country: string | null;
  /** Only for a caller with Services Write; absent otherwise (049: invited providers too). */
  providers?: ProviderFees[];
}

export interface BillingSettingsInput {
  vat_rate?: number | string;
  vat_exempt_citizens?: boolean;
  default_new_consultation_fee?: number | string;
  default_follow_up_fee?: number | string;
  /** Owner decision 2026-12-29: the whole ladder, replaced as sent; an empty list clears it. Omitted = leave it as it is. */
  follow_up_fees?: { sequence: number; amount: number }[];
  payment_terms_days?: number;
  max_discount_pct?: number | string | null;
  checkin_payment_required?: boolean;
  checkin_payment_rule?: CheckinPaymentRule;
  /** MVP v1.37 §12 rule 34: an ISO 4217 code, while the clinic has no money records. */
  currency?: string;
}

export interface ProviderFeesInput {
  new_consultation_fee?: number | string | null;
  follow_up_fee?: number | string | null;
}

export const get = async (): Promise<BillingSettings> => (await api.get<BillingSettings>('/billing-settings')).data;

/** Services Write (Owner, Admin). */
export const update = async (input: BillingSettingsInput): Promise<Omit<BillingSettings, 'providers'>> =>
  (await api.put<Omit<BillingSettings, 'providers'>>('/billing-settings', input)).data;

/** A provider's own fees; `null` returns a fee to the default (422 for a user who is not a provider). */
export const updateFees = async (userId: string, input: ProviderFeesInput): Promise<{ id: string; new_consultation_fee: string | null; follow_up_fee: string | null }> =>
  (await api.put(`/users/${userId}/fees`, input)).data;
