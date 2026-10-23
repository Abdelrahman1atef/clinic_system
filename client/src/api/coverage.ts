import api from './client';

/** 021 US19 (MVP v1.16 §7 rule 13): how the patient's file is paid. A patient without a coverage is cash. */
export type FileType = 'cash' | 'discount' | 'insurance';

/** Worked out by the server on each read: expired once the card's date is past, expiring within 30 days. */
export type CoverageStatus = 'valid' | 'expiring' | 'expired';

export interface Coverage {
  id: string;
  patient_id: string;
  file_type: FileType;
  discount_pct: number | null;
  /** Kept on the coverage even after the company is deactivated (`is_active: false`). */
  insurance_company: { id: string; name: string; name_ar: string | null; is_active: boolean } | null;
  insurance_class: string | null;
  policy_number: string | null;
  policy_name: string | null;
  member_number: string | null;
  /** `YYYY-MM-DD`. */
  card_expiry: string | null;
  copay_pct: number | null;
  medication_copay_pct: number | null;
  is_current: boolean;
  valid_from: string;
  valid_to: string | null;
  recorded_by: { id: string; name: string; name_ar: string | null };
  status: CoverageStatus;
  created_at: string;
}

/** What a Today board card carries of the patient's coverage (`null` = cash). */
export interface CoverageBrief {
  file_type: FileType;
  company: { id: string; name: string; name_ar: string | null } | null;
  status: CoverageStatus;
}

/** A new current coverage: only the fields of its file type are sent (the server drops the others). */
export interface CoverageInput {
  file_type: FileType;
  discount_pct?: number | null;
  insurance_company_id?: string | null;
  insurance_class?: string | null;
  policy_number?: string | null;
  policy_name?: string | null;
  member_number?: string | null;
  card_expiry?: string | null;
  copay_pct?: number | null;
  medication_copay_pct?: number | null;
  /** 037 (MVP v1.33 §7 rule 13): an insurance coverage needs the patient's ID; sent here, it is saved on the patient too. */
  national_id?: string | null;
  national_id_type?: 'national_id' | 'iqama' | 'passport' | 'border_number' | null;
}

/** The current coverage, or `null` (cash) — Patients Read. */
export const get = async (patientId: string): Promise<Coverage | null> => (await api.get<Coverage | null>(`/patients/${patientId}/coverage`)).data;

/** Every coverage of the patient, the current one first — Patients Read. */
export const history = async (patientId: string): Promise<Coverage[]> =>
  (await api.get<{ items: Coverage[] }>(`/patients/${patientId}/coverages`)).data.items;

/** Records a new current coverage; the one it replaces is kept as history — Patients Update. 422 per field. */
export const save = async (patientId: string, input: CoverageInput): Promise<Coverage> => (await api.put<Coverage>(`/patients/${patientId}/coverage`, input)).data;
