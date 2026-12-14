import type { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { PERSON_SELECT } from '../../shared/person';
import { nextSequenceTx } from '../../shared/sequence';
import { beforeTimestamp, type TimelinePage } from '../../shared/timeline-page';
import { SEED_WORDING } from './visit-document.seed';
import { TEMPLATE_KINDS, type TemplateKind } from './visit-document.constants';
import { lockCareEpisodeForEncounter } from '../care-episode/care-episode.lock';

/** v1.63.14 (MVP §29): visit document rows, the wording templates and the small reads the prints need. The service decides; nothing here is a rule. */

export type Tx = Prisma.TransactionClient;

const DOCUMENT_INCLUDE = {
  issuer: { select: PERSON_SELECT },
  canceller: { select: PERSON_SELECT },
  superseded_by: { select: { id: true, number: true } },
  encounter: { select: { id: true, encounter_number: true, encounter_date: true, status: true, provider_id: true, branch_id: true, end_time: true } },
  patient: { select: { id: true, patient_number: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
} satisfies Prisma.VisitDocumentInclude;

export type DocumentRow = Prisma.VisitDocumentGetPayload<{ include: typeof DOCUMENT_INCLUDE }>;
export type TemplateRow = Prisma.VisitDocumentTemplateGetPayload<object>;

export const findById = (id: string, organization_id: string) => prisma.visitDocument.findFirst({ where: { id, organization_id }, include: DOCUMENT_INCLUDE });

export const listByEncounter = (encounter_id: string, organization_id: string) =>
  prisma.visitDocument.findMany({ where: { encounter_id, organization_id }, include: DOCUMENT_INCLUDE, orderBy: [{ issued_at: 'desc' }, { id: 'desc' }] });

export const listByPatient = (patient_id: string, organization_id: string, take: number) =>
  prisma.visitDocument.findMany({ where: { patient_id, organization_id }, include: DOCUMENT_INCLUDE, orderBy: [{ issued_at: 'desc' }, { id: 'desc' }], take });

export const timelineRows = (patient_id: string, organization_id: string, page: TimelinePage) =>
  prisma.visitDocument.findMany({
    where: { patient_id, organization_id, ...beforeTimestamp<Prisma.VisitDocumentWhereInput>('issued_at', 'visit_document', page) },
    select: { id: true, kind: true, number: true, status: true, issued_at: true, cancelled_at: true, cancel_reason: true, issued_by: true, issuer: { select: { id: true, first_name: true, last_name: true } } },
    orderBy: [{ issued_at: 'desc' }, { id: 'desc' }],
    take: page.limit,
  });

export const findTimezone = async (organization_id: string): Promise<string> =>
  (await prisma.organization.findUnique({ where: { id: organization_id }, select: { timezone: true } }))?.timezone ?? 'Asia/Riyadh';

export const findCountry = async (organization_id: string) =>
  (await prisma.organization.findUnique({ where: { id: organization_id }, select: { country: true } }))?.country;

export const findRestTemplateSelection = (organization_id: string) =>
  prisma.organization.findUnique({ where: { id: organization_id }, select: { country: true, visit_document_rest_template_id: true } });

export const updateRestTemplateSelection = (organization_id: string, template_id: string) =>
  prisma.organization.update({ where: { id: organization_id }, data: { visit_document_rest_template_id: template_id }, select: { country: true, visit_document_rest_template_id: true } });

/** The issuer: a provider with a licence signs (VD3). Read here because a doctor holds no Users Read. */
export const findUser = (id: string, organization_id: string) =>
  prisma.user.findFirst({ where: { id, organization_id }, select: { ...PERSON_SELECT, is_provider: true, license_number: true, specialty: true } });

/** VD9: the print's letterhead - clinic (names, licence, phone, logo flag), branch (address, phone) and patient box (names, file number, date of birth, gender, ID number). */
export const findLetterhead = (organization_id: string, branch_id: string, patient_id: string) =>
  Promise.all([
    prisma.organization.findUnique({ where: { id: organization_id }, select: { id: true, name: true, name_ar: true, license_number: true, phone: true, logo: true } }),
    prisma.branch.findFirst({ where: { id: branch_id, organization_id }, select: { id: true, name: true, name_ar: true, address: true, city: true, phone: true } }),
    prisma.patient.findFirst({
      where: { id: patient_id, organization_id },
      select: { id: true, patient_number: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true, date_of_birth: true, gender: true, national_id: true, status: true },
    }),
  ]);

/** VD6: the earliest booked appointment of the patient after the visit's day - the review notice's date when the visit set none. */
export const findNextBooked = (patient_id: string, organization_id: string, after: Date) =>
  prisma.appointment.findFirst({
    where: { patient_id, organization_id, date: { gt: after }, status: { in: ['scheduled', 'confirmed'] } },
    select: { date: true, start_time: true },
    orderBy: [{ date: 'asc' }, { start_time: 'asc' }],
  });

// ---- templates (VD7) ----------------------------------------------------------------------------------------------------

/** Insert-only: a template missing for the organisation is created from the seed wording; an existing one is never touched. */
export const ensureTemplates = async (organization_id: string): Promise<TemplateRow[]> => {
  const have = await prisma.visitDocumentTemplate.findMany({ where: { organization_id } });
  const missing = TEMPLATE_KINDS.filter((kind) => !have.some((t) => t.kind === kind));
  if (missing.length === 0) return have;
  await prisma.visitDocumentTemplate.createMany({
    data: missing.map((kind) => ({ organization_id, kind, body_en: SEED_WORDING[kind].body_en, body_ar: SEED_WORDING[kind].body_ar, is_seed: true })),
    skipDuplicates: true,
  });
  return prisma.visitDocumentTemplate.findMany({ where: { organization_id } });
};

/** An edit replaces the wording and clears the confirmation - in one write, so there is no moment a changed text stays confirmed. */
export const updateTemplate = (organization_id: string, kind: TemplateKind, data: { body_en: string; body_ar: string; updated_by: string }) =>
  prisma.visitDocumentTemplate.update({
    where: { organization_id_kind: { organization_id, kind } },
    data: { body_en: data.body_en, body_ar: data.body_ar, updated_by: data.updated_by, is_seed: false, confirmed_at: null, confirmed_by: null },
  });

export const confirmTemplate = (organization_id: string, kind: TemplateKind, confirmed_by: string) =>
  prisma.visitDocumentTemplate.update({ where: { organization_id_kind: { organization_id, kind } }, data: { confirmed_at: new Date(), confirmed_by } });

// ---- issue and cancel (VD7, VD11) ---------------------------------------------------------------------------------------

/** One transaction: the number from the yearly counter, then the row - issued at once, immutable from then on. */
export const issue = (organization_id: string, sequenceName: string, numberOf: (value: number) => string,
  data: Omit<Prisma.VisitDocumentUncheckedCreateInput, 'organization_id' | 'number' | 'status'>,
  authorize?: (tx: Tx) => Promise<void>) =>
  prisma.$transaction(async (tx) => {
    await lockCareEpisodeForEncounter(tx, data.encounter_id);
    await authorize?.(tx);
    const number = numberOf(await nextSequenceTx(tx, organization_id, sequenceName));
    const created = await tx.visitDocument.create({ data: { ...data, organization_id, number, status: 'issued' }, select: { id: true } });
    return tx.visitDocument.findUniqueOrThrow({ where: { id: created.id }, include: DOCUMENT_INCLUDE });
  });

/** VD11: issued -> cancelled with who, when and why; `false` when it was not issued any more (compare-and-set). */
export const cancel = async (id: string, organization_id: string, cancelled_by: string, cancel_reason: string, encounter_id: string,
  authorize?: (tx: Tx) => Promise<void>): Promise<boolean> => prisma.$transaction(async (tx) => {
    await lockCareEpisodeForEncounter(tx, encounter_id);
    await authorize?.(tx);
    return (await tx.visitDocument.updateMany({ where: { id, organization_id, encounter_id, status: 'issued' },
      data: { status: 'cancelled', cancelled_at: new Date(), cancelled_by, cancel_reason } })).count === 1;
  });
