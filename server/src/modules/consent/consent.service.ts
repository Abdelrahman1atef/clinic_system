import type { MessageChannel } from '@prisma/client';
import { AppError, notFound } from '../../shared/errors';
import { personRef, type PersonRef } from '../../shared/person';
import * as auditService from '../audit/audit.service';
import * as consentRepository from './consent.repository';
import { CHANNEL_CONSENT_FIELD, CONSENT_ENTITY_TYPE, CONSENT_FIELDS, DEFAULT_CONSENT, type ConsentFlags } from './consent.constants';

export { DEFAULT_CONSENT, CHANNEL_CONSENT_FIELD, type ConsentFlags } from './consent.constants';

/**
 * 023 US5 (MVP v1.18 §13 rule 13, §14 MarketingConsent, research R7): the patient's communication preferences — read
 * with Patients Read, recorded with Patients Update (each change stores the date and the user, and is audited as a
 * `marketing_consent` update whose entity is the patient). No record = the defaults. The send path and the scheduler
 * read the flags through `forPatient` / `forPatients` (no access check: the caller already resolved the patient).
 */

export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
}

export interface RequestMeta {
  ip_address: string | null;
  user_agent: string | null;
}

/** contracts/endpoints.md `Consent`. */
export interface Consent extends ConsentFlags {
  consent_date: Date | null;
  updated_by: PersonRef | null;
  /** `false` = nothing recorded yet: the flags are the defaults. */
  recorded: boolean;
}

const flagsOf = (row: Partial<ConsentFlags> | null | undefined): ConsentFlags =>
  row
    ? { whatsapp_opt_in: !!row.whatsapp_opt_in, sms_opt_in: !!row.sms_opt_in, email_opt_in: !!row.email_opt_in, marketing_opt_in: !!row.marketing_opt_in }
    : { ...DEFAULT_CONSENT };

const present = (row: consentRepository.ConsentRow | null): Consent =>
  row
    ? { ...flagsOf(row), consent_date: row.consent_date, updated_by: row.updater ? personRef(row.updater) : null, recorded: true }
    : { ...DEFAULT_CONSENT, consent_date: null, updated_by: null, recorded: false };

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

/** The audited view: the four flags and whether a record exists (the first save of the defaults is a change too). */
const snapshotOf = (consent: Consent) => ({ ...flagsOf(consent), recorded: consent.recorded });

/**
 * `PUT /patients/:id/consent` (Patients Update): the named flags change, the others keep their value (the defaults
 * when nothing was recorded). At least one flag must be sent (the validator checked each is a boolean).
 */
export const updateConsent = async (
  patient_id: string, body: Record<string, unknown>, actor: Actor, meta: RequestMeta, now: Date = new Date()
): Promise<Consent> => {
  await patientOrThrow(patient_id, actor.organization_id);
  const input = Object.fromEntries(CONSENT_FIELDS.filter((f) => typeof body[f] === 'boolean').map((f) => [f, body[f] as boolean]));
  if (Object.keys(input).length === 0) {
    throw new AppError(422, 'consent.nothing_to_change', [{ field: 'consent', key: 'consent.nothing_to_change' }]);
  }
  const before = present(await consentRepository.findByPatient(patient_id));
  const saved = present(await consentRepository.upsert(patient_id, { ...flagsOf(before), ...input }, actor.id, now));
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
