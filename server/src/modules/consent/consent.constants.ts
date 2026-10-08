import type { MarketingConsentMethod, MessageChannel } from '@prisma/client';

/**
 * 023 (MVP v1.18 §13 rule 13, §14 MarketingConsent, research R7): a patient's communication preferences. Service
 * messages (every trigger and every manual message) use the three channel opt-ins; marketing (feature 024) needs
 * `marketing_opt_in`.
 */
export const CONSENT_FIELDS = ['whatsapp_opt_in', 'sms_opt_in', 'email_opt_in', 'marketing_opt_in'] as const;
export type ConsentField = (typeof CONSENT_FIELDS)[number];
export type ConsentFlags = Record<ConsentField, boolean>;

/** §14 rules 1–2: a patient without a record — WhatsApp, SMS and e-mail on, marketing off. */
export const DEFAULT_CONSENT: Readonly<ConsentFlags> = Object.freeze({
  whatsapp_opt_in: true,
  sms_opt_in: true,
  email_opt_in: true,
  marketing_opt_in: false,
});

/** The opt-in a service message on each channel needs. */
export const CHANNEL_CONSENT_FIELD: Readonly<Record<MessageChannel, ConsentField>> = {
  whatsapp: 'whatsapp_opt_in',
  sms: 'sms_opt_in',
  email: 'email_opt_in',
};

/** The audit entity a change is recorded as (entity id = the patient's id). */
export const CONSENT_ENTITY_TYPE = 'marketing_consent';

/**
 * 024 (MVP v1.19 §14 rule 19, research R15): how staff record that marketing consent was given or withdrawn.
 * `patient_reply` is not among them — only the WhatsApp webhook writes it (rule 20).
 */
export const STAFF_CONSENT_METHODS = ['in_person', 'phone', 'signed_form'] as const satisfies readonly MarketingConsentMethod[];
export type StaffConsentMethod = (typeof STAFF_CONSENT_METHODS)[number];

/** Rule 19: switching marketing on or off without a method records it as given / withdrawn in person. */
export const DEFAULT_CONSENT_METHOD: StaffConsentMethod = 'in_person';

/** Rule 20: what a stop reply on WhatsApp records. */
export const PATIENT_REPLY_METHOD: MarketingConsentMethod = 'patient_reply';
