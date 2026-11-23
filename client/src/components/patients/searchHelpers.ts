import type { Patient } from '../../api/patients';
import type { PatientFormValues } from './form-values';

/**
 * Owner's request 2026-11-23 (a better search flow in the header and on the dashboard): small pieces both patient
 * searches share — the patients opened from a search in this session and the typed text carried into *Register new
 * patient* when nothing matched (the matched text is marked by SearchHighlight).
 */

/** What a recent-patient row needs - no clinical data. */
export type RecentPatient = Pick<Patient, 'id' | 'patient_number' | 'phone' | 'first_name' | 'last_name' | 'first_name_ar' | 'last_name_ar' | 'gender' | 'photo_url'>;

const RECENT_LIMIT = 5;
/** In memory only (never browser storage - 026), per signed-in user, gone on reload. */
const recentByUser = new Map<string, RecentPatient[]>();

export const rememberPatient = (userId: string | undefined, p: RecentPatient) => {
  if (!userId) return;
  const kept = (recentByUser.get(userId) ?? []).filter((r) => r.id !== p.id);
  const { id, patient_number, phone, first_name, last_name, first_name_ar, last_name_ar, gender, photo_url } = p;
  recentByUser.set(userId, [{ id, patient_number, phone, first_name, last_name, first_name_ar, last_name_ar, gender, photo_url }, ...kept].slice(0, RECENT_LIMIT));
};

export const recentPatients = (userId: string | undefined): RecentPatient[] => (userId ? (recentByUser.get(userId) ?? []) : []);

/** Test seam. */
export const forgetRecentPatients = () => recentByUser.clear();

const ARABIC_DIGITS = /[٠-٩]/g;
const toLatinDigits = (s: string) => s.replace(ARABIC_DIGITS, (d) => String(d.charCodeAt(0) - 0x0660));

/**
 * The registration form's starting values from what was typed: a phone number into *Phone*, a name into the first and
 * last name (the Arabic fields for Arabic text); a file number or anything else with digits fills nothing.
 */
export const prefillFromSearch = (raw: string): Partial<PatientFormValues> => {
  const term = toLatinDigits(raw.trim());
  if (!term) return {};
  if (/^\+?[\d\s()-]+$/.test(term)) return term.replace(/\D/g, '').length >= 6 ? { phone: term } : {};
  if (/\d/.test(term)) return {};
  const [first, ...rest] = term.split(/\s+/);
  const last = rest.join(' ');
  return /[؀-ۿ]/.test(term) ? { first_name_ar: first, last_name_ar: last } : { first_name: first, last_name: last };
};

/** The navigation state *Register new patient* passes to /patients/new (kept out of the address: it may be a name or phone). */
export interface RegisterPrefillState {
  prefill?: Partial<PatientFormValues>;
}
