import type { MarketingConsentMethod, Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { PERSON_SELECT } from '../../shared/person';
import { PATIENT_REPLY_METHOD, type ConsentFlags } from './consent.constants';

const FLAGS_SELECT = { patient_id: true, whatsapp_opt_in: true, sms_opt_in: true, email_opt_in: true, marketing_opt_in: true } as const;

const CONSENT_SELECT = {
  ...FLAGS_SELECT,
  consent_date: true,
  updater: { select: PERSON_SELECT },
  // 024 (MVP v1.19 §14 rule 19): how, when and by whom marketing consent was last given or withdrawn.
  marketing_method: true,
  marketing_changed_at: true,
  marketing_changer: { select: PERSON_SELECT },
} satisfies Prisma.MarketingConsentSelect;

export type ConsentRow = Prisma.MarketingConsentGetPayload<{ select: typeof CONSENT_SELECT }>;
export type ConsentFlagsRow = Prisma.MarketingConsentGetPayload<{ select: typeof FLAGS_SELECT }>;

/** 024 rule 19: the marketing columns a change of marketing consent writes (`null` when it changes nothing about marketing). */
export interface MarketingChange {
  marketing_method: MarketingConsentMethod;
  marketing_changed_at: Date;
  marketing_changed_by: string | null;
}

/** A patient of the organisation (404 otherwise — another clinic's patient looks absent). */
export const findPatient = (id: string, organization_id: string) =>
  prisma.patient.findFirst({ where: { id, branch: { organization_id } }, select: { id: true, branch_id: true } });

export const findByPatient = (patient_id: string) => prisma.marketingConsent.findUnique({ where: { patient_id }, select: CONSENT_SELECT });

export const findFlags = (patient_id: string) => prisma.marketingConsent.findUnique({ where: { patient_id }, select: FLAGS_SELECT });

export const findFlagsOfPatients = (patient_ids: readonly string[]) =>
  prisma.marketingConsent.findMany({ where: { patient_id: { in: [...patient_ids] } }, select: FLAGS_SELECT });

/**
 * 024 rule 20 (research R15/R16): the patients of the whole installation (one WhatsApp sender number — spec Assumptions)
 * a WhatsApp number reaches — their WhatsApp number, or their phone when they have no WhatsApp number (023 rule 12, as
 * `message.recipient.ts` picks it) — whose marketing consent is on. No record = marketing off: nothing to switch off.
 */
export const findPatientsByWhatsApp = (e164: string, organizationIds: readonly string[]) =>
  prisma.patient.findMany({
    where: {
      branch: { organization_id: { in: [...organizationIds] } },
      OR: [{ whatsapp_normalized: e164 }, { whatsapp_number: null, phone_normalized: e164 }, { whatsapp_number: '', phone_normalized: e164 }],
      marketing_consent: { is: { marketing_opt_in: true } },
    },
    select: { id: true },
  });

/**
 * Rule 20: marketing off by the patient's own reply — method `patient_reply`, no user (the record's date and user too:
 * no staff member changed it); the other flags are kept. Conditional on marketing still being on; the rows switched off.
 */
export const optOutMarketing = async (patient_ids: readonly string[], now: Date): Promise<string[]> => {
  // E1 (D7): the patients actually switched off are returned - each gets one confirmation; a patient already off gets none.
  const on = (await prisma.marketingConsent.findMany({ where: { patient_id: { in: [...patient_ids] }, marketing_opt_in: true }, select: { patient_id: true } })).map((row) => row.patient_id);
  if (on.length === 0) return [];
  await prisma.marketingConsent.updateMany({
    where: { patient_id: { in: on }, marketing_opt_in: true },
    data: {
      marketing_opt_in: false, marketing_method: PATIENT_REPLY_METHOD, marketing_changed_at: now, marketing_changed_by: null, consent_date: now, updated_by: null,
    },
  });
  return on;
};

/**
 * §14 / rule 13: the first change creates the record; every change stamps the date and the user. 024 rule 19: a change
 * of marketing consent also writes its method, time and user; any other change leaves those columns as they are.
 */
export const upsert = (
  patient_id: string,
  flags: ConsentFlags,
  marketing: MarketingChange | null,
  updated_by: string,
  now: Date,
  changed: Partial<ConsentFlags> = flags
) =>
  prisma.marketingConsent.upsert({
    where: { patient_id },
    create: { patient_id, ...flags, ...(marketing ?? {}), consent_date: now, updated_by },
    // Audit 2026-10-19 (P3): an existing record gets only the flags this change names — a STOP reply landing between
    // the read and this write keeps marketing off instead of being overwritten with the value read before it.
    update: { ...changed, ...(marketing ?? {}), consent_date: now, updated_by },
    select: CONSENT_SELECT,
  });
