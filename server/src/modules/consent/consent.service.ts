import type { MarketingConsentMethod, MessageChannel } from '@prisma/client';
import { AppError, notFound } from '../../shared/errors';
import { personRef, type PersonRef } from '../../shared/person';
import * as auditService from '../audit/audit.service';
import * as consentRepository from './consent.repository';
import {
  CHANNEL_CONSENT_FIELD, CONSENT_ENTITY_TYPE, CONSENT_FIELDS, DEFAULT_CONSENT, DEFAULT_CONSENT_METHOD, STAFF_CONSENT_METHODS,
  type ConsentFlags, type StaffConsentMethod,
} from './consent.constants';

export { DEFAULT_CONSENT, CHANNEL_CONSENT_FIELD, type ConsentFlags } from './consent.constants';

/**
 * 023 US5 (MVP v1.18 §13 rule 13, §14 MarketingConsent, research R7): the patient's communication preferences — read
 * with Patients Read, recorded with Patients Update (each change stores the date and the user, and is audited as a
 * `marketing_consent` update whose entity is the patient). No record = the defaults. The send path and the scheduler
 * read the flags through `forPatient` / `forPatients` (no access check: the caller already resolved the patient).
 * 024 (MVP v1.19 §14 rules 19–20, research R15): each change of marketing consent also records how (in person, phone,
 * signed form — or the patient's own WhatsApp stop reply, `optOutByWhatsApp`), when and by whom.
 */

import { runAsOrganization } from '../../shared/request-context';

export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
}

export interface RequestMeta {
  ip_address: string | null;
  user_agent: string | null;
}

/** contracts/endpoints.md `Consent` (+ 024: how, when and by whom marketing consent was last given or withdrawn). */
export interface Consent extends ConsentFlags {
  consent_date: Date | null;
  updated_by: PersonRef | null;
  /** 024 rule 19: `null` while marketing consent was never changed (or before 024 — the audit log has that history). */
  marketing_method: MarketingConsentMethod | null;
  marketing_changed_at: Date | null;
  /** Empty for a patient's own WhatsApp stop reply (rule 20). */
  marketing_changed_by: PersonRef | null;
  /** `false` = nothing recorded yet: the flags are the defaults. */
  recorded: boolean;
}

const flagsOf = (row: Partial<ConsentFlags> | null | undefined): ConsentFlags =>
  row
    ? { whatsapp_opt_in: !!row.whatsapp_opt_in, sms_opt_in: !!row.sms_opt_in, email_opt_in: !!row.email_opt_in, marketing_opt_in: !!row.marketing_opt_in }
    : { ...DEFAULT_CONSENT };

const present = (row: consentRepository.ConsentRow | null): Consent =>
  row
    ? {
        ...flagsOf(row),
        consent_date: row.consent_date,
        updated_by: row.updater ? personRef(row.updater) : null,
        marketing_method: row.marketing_method,
        marketing_changed_at: row.marketing_changed_at,
        marketing_changed_by: row.marketing_changer ? personRef(row.marketing_changer) : null,
        recorded: true,
      }
    : { ...DEFAULT_CONSENT, consent_date: null, updated_by: null, marketing_method: null, marketing_changed_at: null, marketing_changed_by: null, recorded: false };

const patientOrThrow = async (patient_id: string, organization_id: string) => {
  const patient = await consentRepository.findPatient(patient_id, organization_id);
  if (!patient) throw notFound('errors.patient_not_found');
  return patient;
};

/** `GET /patients/:id/consent` (Patients Read): the record, or the defaults with `recorded: false`. */
export const getConsent = async (patient_id: string, organization_id: string): Promise<Consent> => {
  await patientOrThrow(patient_id, organization_id);
  return present(await consentRepository.findByPatient(patient_id));
};

/**
 * The audited view: the four flags, how marketing consent was last given or withdrawn (024 — its time and user are the
 * entry's own) and whether a record exists (the first save of the defaults is a change too).
 */
const snapshotOf = (consent: Consent) => ({ ...flagsOf(consent), marketing_method: consent.marketing_method, recorded: consent.recorded });

const isStaffMethod = (value: unknown): value is StaffConsentMethod =>
  typeof value === 'string' && (STAFF_CONSENT_METHODS as readonly string[]).includes(value);

/**
 * 024 rule 19 (research R15): the marketing columns this change writes — when marketing is switched on or off (the
 * method sent, else in person), or when a different method alone is sent while marketing is (and stays) on; `null`
 * otherwise (a channel-only change, the same values again, or a method while marketing stays off — it is ignored).
 */
const marketingChangeOf = (
  before: Consent, input: Partial<ConsentFlags>, method: StaffConsentMethod | undefined, actor: Actor, now: Date
): consentRepository.MarketingChange | null => {
  const switched = input.marketing_opt_in !== undefined && input.marketing_opt_in !== before.marketing_opt_in;
  const staysOn = before.marketing_opt_in && input.marketing_opt_in !== false;
  const methodChanged = method !== undefined && staysOn && method !== before.marketing_method;
  if (!switched && !methodChanged) return null;
  return { marketing_method: method ?? DEFAULT_CONSENT_METHOD, marketing_changed_at: now, marketing_changed_by: actor.id };
};

/**
 * `PUT /patients/:id/consent` (Patients Update): the named flags change, the others keep their value (the defaults
 * when nothing was recorded). At least one flag must be sent (the validator checked each is a boolean) — or, while
 * marketing is on, the method alone (024: how the patient agreed, corrected).
 */
export const updateConsent = async (
  patient_id: string, body: Record<string, unknown>, actor: Actor, meta: RequestMeta, now: Date = new Date()
): Promise<Consent> => {
  await patientOrThrow(patient_id, actor.organization_id);
  const input: Partial<ConsentFlags> = Object.fromEntries(CONSENT_FIELDS.filter((f) => typeof body[f] === 'boolean').map((f) => [f, body[f] as boolean]));
  const method = isStaffMethod(body.marketing_method) ? body.marketing_method : undefined;
  const before = present(await consentRepository.findByPatient(patient_id));
  if (Object.keys(input).length === 0 && !(method !== undefined && before.marketing_opt_in)) {
    throw new AppError(422, 'consent.nothing_to_change', [{ field: 'consent', key: 'consent.nothing_to_change' }]);
  }
  const marketing = marketingChangeOf(before, input, method, actor, now);
  const saved = present(await consentRepository.upsert(patient_id, { ...flagsOf(before), ...input }, marketing, actor.id, now, input));
  const changes = auditService.diff(snapshotOf(before), snapshotOf(saved));
  if (changes) {
    await auditService.record({
      organization_id: actor.organization_id,
      branch_id: actor.branch_id,
      user_id: actor.id,
      action: 'update',
      entity_type: CONSENT_ENTITY_TYPE,
      entity_id: patient_id,
      description: auditService.describe('update', CONSENT_ENTITY_TYPE, patient_id),
      changes,
      ip_address: meta.ip_address,
      user_agent: meta.user_agent,
    });
  }
  return saved;
};

/**
 * 024 rule 20 (research R15/R16): a signed WhatsApp stop reply from `e164` — marketing off, method `patient_reply`, for
 * every patient of the installation that number reaches (WhatsApp number, else phone) whose marketing consent is on;
 * the other flags are kept. Not audited (no user — §17 rule 6; the consent row keeps the source and the time). The
 * worker reads the flags before each send, so a queued campaign message is skipped from now on (SC-007). Returns how
 * many patients were switched off.
 */
export const optOutByWhatsApp = async (
  e164: string,
  organizationIds: readonly string[],
  now: Date = new Date(),
  /** E1 (D7): called, as that organisation, with the patients this stop actually switched off - the webhook confirms the opt-out to them once. */
  onSwitchedOff?: (patientIds: string[], organizationId: string) => Promise<void>
): Promise<number> => {
  let switchedOff = 0;
  // 028: each organisation is handled as itself (row-level security).
  for (const organizationId of organizationIds) {
    switchedOff += await runAsOrganization(organizationId, async () => {
      const patients = await consentRepository.findPatientsByWhatsApp(e164, [organizationId]);
      const off = patients.length ? await consentRepository.optOutMarketing(patients.map((p) => p.id), now) : [];
      if (off.length && onSwitchedOff) await onSwitchedOff(off, organizationId);
      return off.length;
    });
  }
  return switchedOff;
};

/** Rule 13: the patient's flags at this moment (the defaults without a record) — for the send path and the worker. */
export const forPatient = async (patient_id: string): Promise<ConsentFlags> => flagsOf(await consentRepository.findFlags(patient_id));

/** The flags of several patients at once (the scheduler) — every id is in the map, the defaults when not recorded. */
export const forPatients = async (patient_ids: readonly string[]): Promise<Map<string, ConsentFlags>> => {
  const unique = [...new Set(patient_ids)];
  const rows = unique.length ? await consentRepository.findFlagsOfPatients(unique) : [];
  const byPatient = new Map(rows.map((r) => [r.patient_id, flagsOf(r)]));
  return new Map(unique.map((id) => [id, byPatient.get(id) ?? { ...DEFAULT_CONSENT }]));
};

/** Whether a service message may use this channel (rule 13). */
export const allowsChannel = (flags: ConsentFlags, channel: MessageChannel): boolean => flags[CHANNEL_CONSENT_FIELD[channel]];
