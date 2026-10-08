import type { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { PERSON_SELECT } from '../../shared/person';
import type { ConsentFlags } from './consent.constants';

const FLAGS_SELECT = { patient_id: true, whatsapp_opt_in: true, sms_opt_in: true, email_opt_in: true, marketing_opt_in: true } as const;

const CONSENT_SELECT = { ...FLAGS_SELECT, consent_date: true, updater: { select: PERSON_SELECT } } satisfies Prisma.MarketingConsentSelect;

export type ConsentRow = Prisma.MarketingConsentGetPayload<{ select: typeof CONSENT_SELECT }>;
export type ConsentFlagsRow = Prisma.MarketingConsentGetPayload<{ select: typeof FLAGS_SELECT }>;

/** A patient of the organisation (404 otherwise — another clinic's patient looks absent). */
export const findPatient = (id: string, organization_id: string) =>
  prisma.patient.findFirst({ where: { id, branch: { organization_id } }, select: { id: true, branch_id: true } });

export const findByPatient = (patient_id: string) => prisma.marketingConsent.findUnique({ where: { patient_id }, select: CONSENT_SELECT });

export const findFlags = (patient_id: string) => prisma.marketingConsent.findUnique({ where: { patient_id }, select: FLAGS_SELECT });

export const findFlagsOfPatients = (patient_ids: readonly string[]) =>
  prisma.marketingConsent.findMany({ where: { patient_id: { in: [...patient_ids] } }, select: FLAGS_SELECT });

/** §14 / rule 13: the first change creates the record; every change stamps the date and the user. */
export const upsert = (patient_id: string, flags: ConsentFlags, updated_by: string, now: Date) =>
  prisma.marketingConsent.upsert({
    where: { patient_id },
    create: { patient_id, ...flags, consent_date: now, updated_by },
    update: { ...flags, consent_date: now, updated_by },
    select: CONSENT_SELECT,
  });
