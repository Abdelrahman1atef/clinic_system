/**
 * Phone matching — MVP v1.5 §7 rule 3 (013 B008-1, research R11).
 *
 * Numbers are *stored and shown as typed*; matching (search, duplicate detection) compares one canonical
 * international form (E.164, `+9665…`). A number typed without a country code takes the dialling code of
 * the patient's branch country (clarification 2026-09-27). The SQL function `canonical_phone()` created by
 * migration `20260927100000_patient_phone_normalized` implements the same rules for the backfill — keep the
 * two in step (parity asserted by tests/patients/phone.test.ts).
 */

import { foldSearchText } from './arabic';

interface DialPlan {
  /** Country calling code, digits only. */
  code: string;
  /** National significant number lengths (without the trunk 0). */
  nsn: readonly number[];
  /** Whether national numbers are written with a leading trunk `0`. */
  trunk: boolean;
}

export const COUNTRY_PHONE: Readonly<Record<string, DialPlan>> = {
  SA: { code: '966', nsn: [9], trunk: true },
  AE: { code: '971', nsn: [8, 9], trunk: true },
  KW: { code: '965', nsn: [8], trunk: false },
  QA: { code: '974', nsn: [8], trunk: false },
  BH: { code: '973', nsn: [8], trunk: false },
  OM: { code: '968', nsn: [8], trunk: false },
  EG: { code: '20', nsn: [8, 9, 10], trunk: true },
  JO: { code: '962', nsn: [8, 9], trunk: true },
};

/** Shorter queries are not treated as phone numbers (they would match far too much). */
export const MIN_PHONE_SEARCH_DIGITS = 6;

const planFor = (iso?: string | null): DialPlan | undefined => (iso ? COUNTRY_PHONE[iso.trim().toUpperCase()] : undefined);
const digitsOf = (value: string) => value.replace(/\D/g, '');

/**
 * Canonical form of a phone number for matching: `+<country code><national number>` when it can be
 * determined, otherwise the plain digits (unknown country, unusual length). `null` for an empty value.
 */
export const canonicalPhone = (raw?: string | null, countryIso?: string | null): string | null => {
  if (!raw) return null;
  const digits = digitsOf(raw);
  if (!digits) return null;
  if (raw.trim().startsWith('+')) return `+${digits}`;
  if (digits.startsWith('00')) return `+${digits.slice(2)}`;
  const plan = planFor(countryIso);
  if (!plan) return digits;
  if (plan.trunk && digits.startsWith('0') && plan.nsn.includes(digits.length - 1)) return `+${plan.code}${digits.slice(1)}`;
  if (digits.startsWith(plan.code) && plan.nsn.includes(digits.length - plan.code.length)) return `+${digits}`;
  if (plan.nsn.includes(digits.length)) return `+${plan.code}${digits}`;
  return digits;
};

/**
 * What a search query must be *contained in* (canonical form) to match a stored phone, or `null` when the
 * query has fewer than MIN_PHONE_SEARCH_DIGITS digits. `+…`/`00…` and a local trunk-0 prefix map to the
 * canonical prefix (`050123` → `+96650123`); other digits stay bare, so `966501…`, `501…` and tails match.
 */
export const phoneSearchNeedle = (query: string, countryIso?: string | null): string | null => {
  const digits = digitsOf(query);
  if (digits.length < MIN_PHONE_SEARCH_DIGITS) return null;
  if (query.trim().startsWith('+')) return `+${digits}`;
  if (digits.startsWith('00')) return `+${digits.slice(2)}`;
  const plan = planFor(countryIso);
  if (plan?.trunk && digits.startsWith('0')) return `+${plan.code}${digits.slice(1)}`;
  return digits;
};

export interface PatientPhoneNeedle {
  value: string;
  country?: string;
  prefix?: boolean;
};

/** 065: match a local trunk prefix in each patient’s branch country, even when searching across branches. */
export const patientPhoneSearchNeedles = (query: string): PatientPhoneNeedle[] => {
  const value = phoneSearchNeedle(foldSearchText(query));
  if (!value) return [];
  if (!value.startsWith('0')) return [{ value }];
  const local = value.slice(1);
  return [{ value, prefix: true }, ...Object.entries(COUNTRY_PHONE)
    .filter(([, plan]) => plan.trunk)
    .map(([country, plan]) => ({ value: `+${plan.code}${local}`, country }))];
};
