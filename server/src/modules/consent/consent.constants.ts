import type { MessageChannel } from '@prisma/client';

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
