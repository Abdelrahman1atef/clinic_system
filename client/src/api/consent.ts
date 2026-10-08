import api from './client';

/** MVP v1.18 §14 MarketingConsent: the patient's four switches. */
export interface ConsentFlags {
  whatsapp_opt_in: boolean;
  sms_opt_in: boolean;
  email_opt_in: boolean;
  marketing_opt_in: boolean;
}

export type ConsentField = keyof ConsentFlags;

/** 023 contracts/endpoints.md `Consent`: `recorded: false` = nothing saved yet (the defaults, no date or user). */
export interface Consent extends ConsentFlags {
  consent_date: string | null;
  updated_by: { id: string; name: string; name_ar: string | null } | null;
  recorded: boolean;
}

/** Patients Read. */
export const get = async (patientId: string): Promise<Consent> => (await api.get<Consent>(`/patients/${patientId}/consent`)).data;

/** Patients Update: the named switches change, the others keep their value; the date and the user are recorded. */
export const update = async (patientId: string, input: Partial<ConsentFlags>): Promise<Consent> =>
  (await api.put<Consent>(`/patients/${patientId}/consent`, input)).data;
