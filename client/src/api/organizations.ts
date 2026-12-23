import api from './client';

export interface Organization {
  id: string;
  name: string;
  name_ar?: string | null;
  email?: string | null;
  phone?: string | null;
  /** The clinic's own details, printed at the foot of an invoice; a blank field prints nothing. */
  address?: string | null;
  payment_instructions?: string | null;
  /** #466: the Arabic variant of each. A document prints its own language when that variant is filled, else the other. */
  address_ar?: string | null;
  payment_instructions_ar?: string | null;
  currency: string;
  timezone: string;
  /**
   * Owner decision 2026-12-22: the clinic's first day of the week — 0 (Sunday) … 6 (Saturday), Saturday by default. The
   * calendar's week view and a weekly report's buckets start here.
   */
  week_starts_on?: number;
  locale: string;
  status: 'active' | 'suspended';
  patient_number_prefix?: string;
  /** 021 (MVP v1.16 §5): the uploaded logo's storage key, or `null`. */
  logo?: string | null;
  /** Where the logo is read (relative to the API base), or `null` without one. */
  logo_url?: string | null;
  /** 021 US20 (MVP v1.16 §5, §9 rule 23): the follow-up window in days, 1–365 (default 14). */
  follow_up_window_days?: number;
  /** 021 US10 (FR-070, research R24): off by default; gates voice dictation for every user in the organisation. */
  voice_dictation_enabled?: boolean;
  /** 028 (§6 rule 22): the Owner requires a second factor of every staff member. */
  mfa_required_for_all?: boolean;
  /** 051 (MVP v1.49 §5, §9 rule 26): off by default; on, every new service is linked to a diagnosis of the patient. */
  services_need_diagnosis?: boolean;
  /** v1.63.10 (MVP §5, §9 rule 31): off by default; on, no new service before the visit has a complaint, a sign or symptom and a diagnosis. */
  services_need_record?: boolean;
  /**
   * 052 (MVP v1.50 §5, §9 rule 23): follow-ups without a service allowed in the window before the next visit is a new
   * consultation; `null` = no limit (a clinic from before v1.50 until its Owner chooses).
   */
  free_follow_ups?: number | null;
  /** 053 (MVP v1.51 §5, §28 RX15): the clinic's licence number printed on prescriptions, and the paper they print on. */
  license_number?: string | null;
  prescription_paper_size?: 'a5' | 'a4';
}

/** 053: the prescription paper sizes. */
export const PRESCRIPTION_PAPER_SIZES = ['a5', 'a4'] as const;

/** FR-122: the follow-up window's limits (the server and the database check them too). */
export const FOLLOW_UP_WINDOW_DAYS = { min: 1, max: 365 } as const;

/** 052: the free follow-ups' limits (the server and the database check them too). */
export const FREE_FOLLOW_UPS = { min: 1, max: 20 } as const;

/** MVP v1.16 §5: JPEG or PNG, at most 2 MB — the server checks the file's own bytes again. */
export const LOGO_MAX_BYTES = 2 * 1024 * 1024;
export const LOGO_TYPES = ['image/jpeg', 'image/png'] as const;

export const get = async (id: string): Promise<Organization> => (await api.get<Organization>(`/organizations/${id}`)).data;

export const update = async (
  id: string,
  input: Partial<
    Pick<
      Organization,
      'name' | 'name_ar' | 'email' | 'phone' | 'patient_number_prefix' | 'follow_up_window_days' | 'voice_dictation_enabled' | 'mfa_required_for_all'
      | 'services_need_diagnosis' | 'services_need_record' | 'free_follow_ups' | 'license_number' | 'prescription_paper_size' | 'week_starts_on'
      | 'address' | 'payment_instructions' | 'address_ar' | 'payment_instructions_ar'
    >
  >
): Promise<Organization> => (await api.put<Organization>(`/organizations/${id}`, input)).data;

/** Organization Write (the Owner): replaces the logo. */
export const uploadLogo = async (id: string, file: File): Promise<Organization> => {
  const form = new FormData();
  form.append('file', file);
  return (await api.post<Organization>(`/organizations/${id}/logo`, form, { headers: { 'Content-Type': 'multipart/form-data' } })).data;
};

/** Any signed-in member: the logo image (404 while there is none). */
export const fetchLogo = async (id: string): Promise<Blob> => (await api.get<Blob>(`/organizations/${id}/logo`, { responseType: 'blob' })).data;
