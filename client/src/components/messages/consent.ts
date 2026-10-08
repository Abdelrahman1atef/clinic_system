import type { Consent, ConsentFlags, ConsentInput, StaffConsentMethod } from '../../api/consent';

/**
 * 023 / 024 (MVP v1.19 §14 rules 1–2, 19–20; research R15): the consent rules the client needs — the defaults (mirror of
 * the server's `DEFAULT_CONSENT`), the methods staff record, what registration sends and the marketing line's key. Pure.
 */

/** §14 rules 1–2: a patient without a record — WhatsApp, SMS and e-mail on, marketing off. */
export const DEFAULT_CONSENT: Readonly<ConsentFlags> = Object.freeze({
  whatsapp_opt_in: true,
  sms_opt_in: true,
  email_opt_in: true,
  marketing_opt_in: false,
});

export const CONSENT_FLAGS = ['whatsapp_opt_in', 'sms_opt_in', 'email_opt_in', 'marketing_opt_in'] as const satisfies readonly (keyof ConsentFlags)[];

/** Rule 19: how staff record that marketing consent was given or withdrawn (`patient_reply` is the webhook's alone). */
export const STAFF_CONSENT_METHODS: readonly StaffConsentMethod[] = ['in_person', 'phone', 'signed_form'];

/** Rule 19: in person unless the user says otherwise. */
export const DEFAULT_CONSENT_METHOD: StaffConsentMethod = 'in_person';

export const isStaffMethod = (value: unknown): value is StaffConsentMethod =>
  typeof value === 'string' && (STAFF_CONSENT_METHODS as readonly string[]).includes(value);

/** The registration form's choices: the four switches and, for marketing, how the patient agreed. */
export interface ConsentChoicesValue extends ConsentFlags {
  marketing_method: StaffConsentMethod;
}

export const DEFAULT_CONSENT_CHOICES: Readonly<ConsentChoicesValue> = Object.freeze({ ...DEFAULT_CONSENT, marketing_method: DEFAULT_CONSENT_METHOD });

/**
 * Rule 19 / FR-027: what registration records for the new patient — the switches that differ from the defaults (and, with
 * marketing on, its method); `null` when every choice is a default (no record is needed, no request is sent).
 */
export const registrationConsentInput = (choices: ConsentChoicesValue | null | undefined): ConsentInput | null => {
  if (!choices) return null;
  const input: ConsentInput = {};
  for (const flag of CONSENT_FLAGS) if (choices[flag] !== DEFAULT_CONSENT[flag]) input[flag] = choices[flag];
  if (Object.keys(input).length === 0) return null;
  if (input.marketing_opt_in) input.marketing_method = choices.marketing_method;
  return input;
};

/**
 * The marketing line's locale key (`consent.marketing_line.<agreed|withdrawn>_<method>`) — *Agreed in person on …*,
 * *Withdrawn by phone on …*, *Stopped by WhatsApp reply on …*; `null` while marketing consent never changed (or before
 * 024 — no method recorded).
 */
export const marketingLineKey = (consent: Pick<Consent, 'marketing_opt_in' | 'marketing_method' | 'marketing_changed_at'>): string | null => {
  const { marketing_opt_in, marketing_method, marketing_changed_at } = consent;
  if (!marketing_method || !marketing_changed_at) return null;
  if (marketing_method === 'patient_reply') return marketing_opt_in ? null : 'consent.marketing_line.withdrawn_patient_reply';
  return `consent.marketing_line.${marketing_opt_in ? 'agreed' : 'withdrawn'}_${marketing_method}`;
};
