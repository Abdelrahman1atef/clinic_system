import { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { lockCareEpisodeForEncounter } from '../care-episode/care-episode.lock';
import { nextSequenceTx } from '../../shared/sequence';
import { beforeTimestamp, type TimelinePage } from '../../shared/timeline-page';

/**
 * 038 (MVP v1.34 §27): the only file touching Prisma for the dermatology module (constitution VI). Every look-up names
 * the organisation as well (027 isolation by construction); row-level security is the second wall.
 */

const NAME_SELECT = { id: true, first_name: true, last_name: true } as const;
type EpisodeWriteAuthorization = (tx: Prisma.TransactionClient) => Promise<void>;

const authorizeEncounterWrite = async (tx: Prisma.TransactionClient, encounterId: string | null | undefined, authorize?: EpisodeWriteAuthorization) => {
  if (!encounterId || !authorize) return;
  await lockCareEpisodeForEncounter(tx, encounterId);
  await authorize(tx);
};

export const LESION_INCLUDE = {
  creator: { select: NAME_SELECT },
} satisfies Prisma.DermLesionInclude;
export type LesionRow = Prisma.DermLesionGetPayload<{ include: typeof LESION_INCLUDE }>;

export const OBSERVATION_INCLUDE = { recorder: { select: NAME_SELECT } } satisfies Prisma.DermLesionObservationInclude;
export type ObservationRow = Prisma.DermLesionObservationGetPayload<{ include: typeof OBSERVATION_INCLUDE }>;

export const PHOTO_INCLUDE = {
  document: { select: { id: true, title: true, file_name: true, mime_type: true, created_at: true, archived_at: true, encounter_id: true } },
  observation: { select: { id: true, observed_on: true, size_mm: true } },
} satisfies Prisma.DermLesionPhotoInclude;
export type PhotoRow = Prisma.DermLesionPhotoGetPayload<{ include: typeof PHOTO_INCLUDE }>;

export const BIOPSY_INCLUDE = {
  recorder: { select: NAME_SELECT },
  resulter: { select: NAME_SELECT },
  diagnosis_item: { select: { id: true, code: true, name: true, name_ar: true } },
} satisfies Prisma.DermBiopsyInclude;
export type BiopsyRow = Prisma.DermBiopsyGetPayload<{ include: typeof BIOPSY_INCLUDE }>;

export const CONSENT_INCLUDE = { recorder: { select: NAME_SELECT } } satisfies Prisma.DermPhotoConsentInclude;
export type ConsentRow = Prisma.DermPhotoConsentGetPayload<{ include: typeof CONSENT_INCLUDE }>;

// ---- context ------------------------------------------------------------------------------------------------------------

export const findPatient = (id: string, organization_id: string) =>
  prisma.patient.findFirst({ where: { id, organization_id }, select: { id: true, branch_id: true } });

/** The organisation's calendar day is read in its time zone (same rule as 020's intake and 021's microbiology). */
export const findTimezone = async (organization_id: string): Promise<string> =>
  (await prisma.organization.findUnique({ where: { id: organization_id }, select: { timezone: true } }))?.timezone ?? 'UTC';

export const findEncounter = (id: string, organization_id: string) =>
  prisma.encounter.findFirst({ where: { id, organization_id }, select: { id: true, patient_id: true, status: true } });

export const findProcedure = (id: string, organization_id: string) =>
  prisma.procedure.findFirst({ where: { id, organization_id }, select: { id: true, patient_id: true, encounter_id: true, status: true, name: true, performed_at: true } });

export const findDocument = (id: string, organization_id: string) =>
  prisma.document.findFirst({ where: { id, organization_id, archived_at: null }, select: { id: true, patient_id: true } });

export const findCatalogItem = (id: string, organization_id: string) =>
  prisma.clinicalCatalogItem.findFirst({ where: { id, organization_id }, select: { id: true } });

// ---- lesions ------------------------------------------------------------------------------------------------------------

export const findLesion = (id: string, organization_id: string) =>
  prisma.dermLesion.findFirst({ where: { id, organization_id, deleted_at: null }, include: LESION_INCLUDE });

export const listLesions = (patient_id: string, organization_id: string) =>
  prisma.dermLesion.findMany({ where: { patient_id, organization_id, deleted_at: null }, include: LESION_INCLUDE, orderBy: { number: 'asc' } });

/** DM4: the patient's next lesion number from the organisation's counter, in the same transaction as the row. */
export const createLesion = (organization_id: string, data: Omit<Prisma.DermLesionUncheckedCreateInput, 'number' | 'organization_id'>, authorize?: EpisodeWriteAuthorization) =>
  prisma.$transaction(async (tx) => {
    await authorizeEncounterWrite(tx, data.first_encounter_id, authorize);
    const number = await nextSequenceTx(tx, organization_id, `derm_lesion:${data.patient_id}`);
    return tx.dermLesion.create({ data: { ...data, organization_id, number }, include: LESION_INCLUDE });
  });

export const updateLesion = (id: string, data: Prisma.DermLesionUncheckedUpdateInput, encounterId?: string | null, authorize?: EpisodeWriteAuthorization) =>
  prisma.$transaction(async (tx) => {
    await authorizeEncounterWrite(tx, encounterId, authorize);
    return tx.dermLesion.update({ where: { id }, data, include: LESION_INCLUDE });
  });

/** True when anything refers to the lesion (DM4 — it can then only be resolved). */
export const lesionHasRecords = async (id: string, organization_id: string): Promise<boolean> => {
  const [observations, photos, biopsies, settings] = await Promise.all([
    prisma.dermLesionObservation.count({ where: { lesion_id: id, organization_id } }),
    prisma.dermLesionPhoto.count({ where: { lesion_id: id, organization_id } }),
    prisma.dermBiopsy.count({ where: { lesion_id: id, organization_id } }),
    prisma.dermProcedureSettings.count({ where: { organization_id, lesion_ids: { has: id } } }),
  ]);
  return observations + photos + biopsies + settings > 0;
};

/** DM4: serialize soft deletion against all writes to a visit-linked lesion and preserve its child-record restriction. */
export const softDeleteLesionIfEmpty = async (
  id: string,
  organizationId: string,
  encounterId: string | null,
  authorize?: EpisodeWriteAuthorization,
): Promise<boolean> => prisma.$transaction(async (tx) => {
  await authorizeEncounterWrite(tx, encounterId, authorize);
  const [observations, photos, biopsies, settings] = await Promise.all([
    tx.dermLesionObservation.count({ where: { lesion_id: id, organization_id: organizationId } }),
    tx.dermLesionPhoto.count({ where: { lesion_id: id, organization_id: organizationId } }),
    tx.dermBiopsy.count({ where: { lesion_id: id, organization_id: organizationId } }),
    tx.dermProcedureSettings.count({ where: { organization_id: organizationId, lesion_ids: { has: id } } }),
  ]);
  if (observations + photos + biopsies + settings > 0) return false;
  await tx.dermLesion.update({ where: { id }, data: { deleted_at: new Date() } });
  return true;
});

/** The newest observation of each lesion (one query). */
export const latestObservations = async (lesion_ids: string[], organization_id: string) => {
  if (lesion_ids.length === 0) return new Map<string, ObservationRow>();
  const rows = await prisma.dermLesionObservation.findMany({
    where: { lesion_id: { in: lesion_ids }, organization_id },
    include: OBSERVATION_INCLUDE,
    orderBy: [{ observed_on: 'desc' }, { created_at: 'desc' }],
    distinct: ['lesion_id'],
  });
  return new Map(rows.map((r) => [r.lesion_id, r]));
};

export const photoCounts = async (lesion_ids: string[], organization_id: string) => {
  if (lesion_ids.length === 0) return new Map<string, number>();
  const rows = await prisma.dermLesionPhoto.groupBy({ by: ['lesion_id'], where: { lesion_id: { in: lesion_ids }, organization_id }, _count: { _all: true } });
  return new Map(rows.map((r) => [r.lesion_id, r._count._all]));
};

/** Lesions with a biopsy still open (awaiting its result, or resulted and the patient not yet told). */
export const openBiopsyLesions = async (lesion_ids: string[], organization_id: string) => {
  if (lesion_ids.length === 0) return new Set<string>();
  const rows = await prisma.dermBiopsy.findMany({
    where: { lesion_id: { in: lesion_ids }, organization_id, OR: [{ status: 'awaiting_result' }, { status: 'resulted', patient_informed_on: null }] },
    select: { lesion_id: true },
  });
  return new Set(rows.map((r) => r.lesion_id));
};

// ---- observations -------------------------------------------------------------------------------------------------------

/** Saves the observation and the lesion's new size / warning flag together. */
export const createObservation = (data: Prisma.DermLesionObservationUncheckedCreateInput, lesionUpdate: Prisma.DermLesionUncheckedUpdateInput, authorize?: EpisodeWriteAuthorization) =>
  prisma.$transaction(async (tx) => {
    await authorizeEncounterWrite(tx, data.encounter_id, authorize);
    const observation = await tx.dermLesionObservation.create({ data, include: OBSERVATION_INCLUDE });
    const lesion = await tx.dermLesion.update({ where: { id: data.lesion_id }, data: lesionUpdate, include: LESION_INCLUDE });
    return { observation, lesion };
  });

export const listObservations = (lesion_id: string, organization_id: string) =>
  prisma.dermLesionObservation.findMany({ where: { lesion_id, organization_id }, include: OBSERVATION_INCLUDE, orderBy: [{ observed_on: 'desc' }, { created_at: 'desc' }] });

export const findObservation = (id: string, organization_id: string) =>
  prisma.dermLesionObservation.findFirst({ where: { id, organization_id }, select: { id: true, lesion_id: true } });

// ---- photographs --------------------------------------------------------------------------------------------------------

export const createPhoto = (data: Prisma.DermLesionPhotoUncheckedCreateInput, authorize: EpisodeWriteAuthorization | undefined, checkConsent: (tx: Prisma.TransactionClient) => Promise<string | null>) =>
  prisma.$transaction(async (tx) => {
    const encounterId = data.document_id
      ? (await tx.document.findUnique({ where: { id: data.document_id }, select: { encounter_id: true } }))?.encounter_id
      : null;
    await authorizeEncounterWrite(tx, encounterId, authorize);
    const consentId = await checkConsent(tx);
    const photo = await tx.dermLesionPhoto.create({ data, include: PHOTO_INCLUDE });
    return { photo, consentId };
  });

export const listPhotos = (lesion_id: string, organization_id: string) =>
  prisma.dermLesionPhoto.findMany({ where: { lesion_id, organization_id, document: { archived_at: null } }, include: PHOTO_INCLUDE, orderBy: { created_at: 'asc' } });

export const findPhoto = (id: string, lesion_id: string, organization_id: string) =>
  prisma.dermLesionPhoto.findFirst({ where: { id, lesion_id, organization_id }, include: PHOTO_INCLUDE });

export const deletePhoto = (id: string, documentId: string, archivedBy: string, encounterId?: string | null, authorize?: EpisodeWriteAuthorization) =>
  prisma.$transaction(async (tx) => {
    await authorizeEncounterWrite(tx, encounterId, authorize);
    const deleted = await tx.dermLesionPhoto.delete({ where: { id }, include: PHOTO_INCLUDE });
    if (!deleted.document.archived_at) {
      await tx.document.update({ where: { id: documentId }, data: { archived_at: new Date(), archived_by: archivedBy } });
    }
    return deleted;
  });

/** Archives the photograph's document (it stays restorable in the documents list). */
export const archiveDocument = (id: string, archived_by: string) => prisma.document.update({ where: { id }, data: { archived_at: new Date(), archived_by } });

// ---- biopsies -----------------------------------------------------------------------------------------------------------

export const createBiopsy = (data: Prisma.DermBiopsyUncheckedCreateInput, authorize?: EpisodeWriteAuthorization) =>
  prisma.$transaction(async (tx) => {
    await authorizeEncounterWrite(tx, data.encounter_id, authorize);
    return tx.dermBiopsy.create({ data, include: BIOPSY_INCLUDE });
  });

export const findBiopsy = (id: string, organization_id: string) =>
  prisma.dermBiopsy.findFirst({ where: { id, organization_id }, include: { ...BIOPSY_INCLUDE, lesion: { select: { id: true, patient_id: true, number: true, status: true, deleted_at: true } } } });

/** A compare-and-set change: false when the biopsy left `from` first (two people recording at once). */
export const updateBiopsyIf = async (
  id: string,
  from: Prisma.DermBiopsyWhereInput,
  data: Prisma.DermBiopsyUncheckedUpdateManyInput,
  encounterId?: string | null,
  authorize?: EpisodeWriteAuthorization,
): Promise<boolean> => prisma.$transaction(async (tx) => {
  await authorizeEncounterWrite(tx, encounterId, authorize);
  return (await tx.dermBiopsy.updateMany({ where: { id, ...from }, data })).count === 1;
});

/** Saves a visit-linked result and its lesion consequences under the same episode lock. */
export const recordBiopsyResult = async (
  id: string,
  organizationId: string,
  encounterId: string | null,
  data: Prisma.DermBiopsyUncheckedUpdateManyInput,
  authorize?: EpisodeWriteAuthorization,
) => prisma.$transaction(async (tx) => {
  await authorizeEncounterWrite(tx, encounterId, authorize);
  const current = await tx.dermBiopsy.findFirst({
    where: { id, organization_id: organizationId, status: 'awaiting_result' },
    select: { id: true, lesion_id: true, method: true },
  });
  if (!current) return null;
  const lesion = await tx.dermLesion.findFirst({
    where: { id: current.lesion_id, organization_id: organizationId },
    select: { id: true, warning_abcde: true, status: true, status_on: true },
  });
  const lesionUpdate: Prisma.DermLesionUncheckedUpdateInput = {};
  if (lesion?.warning_abcde) lesionUpdate.warning_abcde = false;
  if (current.method === 'excisional' && data.margins === 'clear' && lesion?.status === 'active') {
    lesionUpdate.status = 'excised';
    lesionUpdate.status_on = data.resulted_on as Date;
  }
  const changed = await tx.dermBiopsy.updateMany({ where: { id, organization_id: organizationId, status: 'awaiting_result' }, data });
  if (!changed.count) return null;
  const updatedBiopsy = await tx.dermBiopsy.findUniqueOrThrow({ where: { id }, include: BIOPSY_INCLUDE });
  const updatedLesion = lesion && Object.keys(lesionUpdate).length > 0
    ? await tx.dermLesion.update({ where: { id: lesion.id }, data: lesionUpdate, select: { id: true, warning_abcde: true, status: true, status_on: true } })
    : lesion;
  return { biopsy: updatedBiopsy, beforeLesion: lesion, afterLesion: updatedLesion };
});

export const findBiopsyById = (id: string) => prisma.dermBiopsy.findUnique({ where: { id }, include: BIOPSY_INCLUDE });

export const listBiopsies = (lesion_id: string, organization_id: string) =>
  prisma.dermBiopsy.findMany({ where: { lesion_id, organization_id }, include: BIOPSY_INCLUDE, orderBy: [{ taken_on: 'desc' }, { created_at: 'desc' }] });

/** The follow-up list's open biopsies (DM7), optionally of one recorder, with the patient for the row. */
export const openBiopsies = (organization_id: string, recorded_by?: string) =>
  prisma.dermBiopsy.findMany({
    where: {
      organization_id,
      ...(recorded_by ? { recorded_by } : {}),
      lesion: { deleted_at: null },
      OR: [{ status: 'awaiting_result' }, { status: 'resulted', patient_informed_on: null }],
    },
    include: {
      recorder: { select: NAME_SELECT },
      lesion: {
        select: {
          id: true,
          number: true,
          patient: { select: { id: true, patient_number: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true, phone: true } },
        },
      },
    },
    orderBy: { taken_on: 'asc' },
  });

/** Biopsies awaiting a result since before `before` (DM7 overdue), optionally of one recorder. */
export const overdueBiopsies = (organization_id: string, before: Date, recorded_by?: string) =>
  prisma.dermBiopsy.findMany({
    where: { organization_id, status: 'awaiting_result', taken_on: { lt: before }, lesion: { deleted_at: null }, ...(recorded_by ? { recorded_by } : {}) },
    include: { lesion: { select: { id: true, number: true, patient: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } } } } },
    orderBy: { taken_on: 'asc' },
  });

/**
 * Audit CLN-10 (D10): results recorded and the patient not told - the loop is closed only when the patient is told, whatever the result. Listed once the
 * result is older than `resultedBefore`, or the biopsy had already waited past the turnaround (`takenBefore`): an alert that was open stays open.
 */
export const untoldBiopsies = (organization_id: string, resultedBefore: Date, takenBefore: Date, recorded_by?: string) =>
  prisma.dermBiopsy.findMany({
    where: {
      organization_id,
      status: 'resulted',
      patient_informed_on: null,
      lesion: { deleted_at: null },
      OR: [{ resulted_on: { lt: resultedBefore } }, { taken_on: { lt: takenBefore } }],
      ...(recorded_by ? { recorded_by } : {}),
    },
    include: { lesion: { select: { id: true, number: true, patient: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } } } } },
    orderBy: { taken_on: 'asc' },
  });

// ---- procedure settings -------------------------------------------------------------------------------------------------

export const findSettings = (procedure_id: string, organization_id: string) =>
  prisma.dermProcedureSettings.findFirst({ where: { procedure_id, organization_id } });

export const upsertSettings = (
  organization_id: string,
  procedure_id: string,
  data: { kind: Prisma.DermProcedureSettingsCreateInput['kind']; settings: Prisma.InputJsonValue; lesion_ids: string[] },
  encounterId?: string | null,
  authorize?: EpisodeWriteAuthorization,
) => prisma.$transaction(async (tx) => {
  await authorizeEncounterWrite(tx, encounterId, authorize);
  return tx.dermProcedureSettings.upsert({
    where: { procedure_id },
    create: { organization_id, procedure_id, ...data },
    update: data,
  });
});

export const countLesionsOfPatient = (ids: string[], patient_id: string, organization_id: string) =>
  prisma.dermLesion.count({ where: { id: { in: ids }, patient_id, organization_id, deleted_at: null } });

/** The procedures that name a lesion in their settings (the lesion's treatment history). */
export const settingsForLesion = (lesion_id: string, organization_id: string) =>
  prisma.dermProcedureSettings.findMany({
    where: { organization_id, lesion_ids: { has: lesion_id } },
    include: { procedure: { select: { id: true, name: true, performed_at: true, status: true, encounter_id: true } } },
    orderBy: { created_at: 'desc' },
  });

// ---- photo consents -----------------------------------------------------------------------------------------------------

export const listConsents = (patient_id: string, organization_id: string) =>
  prisma.dermPhotoConsent.findMany({ where: { patient_id, organization_id }, include: CONSENT_INCLUDE, orderBy: [{ consented_on: 'desc' }, { created_at: 'desc' }] });

export const latestConsent = (patient_id: string, organization_id: string, tx: Prisma.TransactionClient = prisma) =>
  tx.dermPhotoConsent.findFirst({ where: { patient_id, organization_id }, include: CONSENT_INCLUDE, orderBy: [{ consented_on: 'desc' }, { created_at: 'desc' }] });

export const createConsent = (data: Prisma.DermPhotoConsentUncheckedCreateInput, tx: Prisma.TransactionClient = prisma) => tx.dermPhotoConsent.create({ data, include: CONSENT_INCLUDE });

export const findConsent = (id: string, organization_id: string) => prisma.dermPhotoConsent.findFirst({ where: { id, organization_id }, include: CONSENT_INCLUDE });

export const updateConsent = (id: string, data: Prisma.DermPhotoConsentUncheckedUpdateInput) =>
  prisma.dermPhotoConsent.update({ where: { id }, data, include: CONSENT_INCLUDE });

// ---- hub and timeline ---------------------------------------------------------------------------------------------------

export const skinCounts = async (patient_id: string, organization_id: string) => {
  const lesions = await prisma.dermLesion.findMany({
    where: { patient_id, organization_id, deleted_at: null },
    select: { id: true, status: true, warning_abcde: true, clinical_concern: true },
  });
  return lesions;
};

/** The patient's dermatology timeline rows, newest first, before the page cursor (all dated by `created_at`). */
export const timelineRows = (patient_id: string, organization_id: string, page: TimelinePage) => {
  const before = beforeTimestamp<Record<string, unknown>>('created_at', 'derm', page);
  return Promise.all([
    prisma.dermLesion.findMany({ where: { patient_id, organization_id, deleted_at: null, ...before }, include: LESION_INCLUDE, orderBy: [{ created_at: 'desc' }, { id: 'desc' }], take: page.limit }),
    prisma.dermLesionObservation.findMany({
      where: { organization_id, lesion: { patient_id, deleted_at: null }, ...before },
      include: { ...OBSERVATION_INCLUDE, lesion: { select: { number: true } }, _count: { select: { photos: true } } },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      take: page.limit,
    }),
    prisma.dermBiopsy.findMany({
      where: { organization_id, lesion: { patient_id, deleted_at: null }, ...before },
      include: { ...BIOPSY_INCLUDE, lesion: { select: { number: true } } },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      take: page.limit,
    }),
  ]);
};
