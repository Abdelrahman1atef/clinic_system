import api from './client';

/** MVP v1.18 §14 MarketingConsent: the patient's four switches. */
export interface ConsentFlags {
  whatsapp_opt_in: boolean;
  sms_opt_in: boolean;
  email_opt_in: boolean;
  marketing_opt_in: boolean;
}

export type ConsentField = keyof ConsentFlags;

/**
 * 024 (MVP v1.19 §14 rule 19): how marketing consent was given or withdrawn — `patient_reply` only by the WhatsApp
 * webhook (rule 20). The rules and defaults live in `components/messages/consent.ts` (this module is mocked in tests).
 */
export type ConsentMethod = 'in_person' | 'phone' | 'signed_form' | 'patient_reply';

/** The methods staff record (the server refuses `patient_reply` from them). */
export type StaffConsentMethod = Exclude<ConsentMethod, 'patient_reply'>;

type PersonRef = { id: string; name: string; name_ar: string | null };

/** 023 contracts/endpoints.md `Consent`: `recorded: false` = nothing saved yet (the defaults, no date or user). */
export interface Consent extends ConsentFlags {
  consent_date: string | null;
  updated_by: PersonRef | null;
  /** 024: how, when and by whom marketing consent was last given or withdrawn (`null` until it changes once). */
  marketing_method: ConsentMethod | null;
  marketing_changed_at: string | null;
  /** Empty for a patient's own WhatsApp stop reply. */
  marketing_changed_by: PersonRef | null;
  recorded: boolean;
}

/** What `PUT /patients/:id/consent` takes: any of the switches, and (024) the method of a marketing change. */
export interface ConsentInput extends Partial<ConsentFlags> {
  marketing_method?: StaffConsentMethod;
}

/** Patients Read. */
export const get = async (patientId: string): Promise<Consent> => (await api.get<Consent>(`/patients/${patientId}/consent`)).data;

/**
 * Patients Update: the named switches change, the others keep their value; the date and the user are recorded. 024: a
 * marketing change records `marketing_method` (in person when absent); the method alone re-saves while marketing is on.
 */
export const update = async (patientId: string, input: ConsentInput): Promise<Consent> =>
  (await api.put<Consent>(`/patients/${patientId}/consent`, input)).data;
