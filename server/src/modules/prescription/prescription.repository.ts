import { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { nextSequenceTx } from '../../shared/sequence';
import { beforeTimestamp, type TimelinePage } from '../../shared/timeline-page';
import { lockCareEpisodeForEncounter } from '../care-episode/care-episode.lock';

/**
 * 053 (MVP v1.51 §28): the only file touching Prisma for prescriptions (constitution VI). Every look-up names the organisation
 * as well (027 isolation by construction); row-level security is the second wall. Writes that must not interleave (issue,
 * cancel, correct, edit) are compare-and-set: they answer `null` when the row left the expected state first.
 */

const NAME_SELECT = { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } as const;

export const PRESCRIPTION_INCLUDE = {
  items: { orderBy: { position: 'asc' as const } },
  diagnoses: { orderBy: { created_at: 'asc' as const }, include: { diagnosis: { select: { id: true, deleted_at: true } } } },
  prescriber: { select: NAME_SELECT },
  canceller: { select: NAME_SELECT },
  superseded_by: { select: { id: true, status: true, deleted_at: true } },
  // Phase 1b (RX16): the visit's day — what the Receptionist's print reach is measured by.
  encounter: { select: { id: true, status: true, encounter_number: true, encounter_date: true } },
} satisfies Prisma.PrescriptionInclude;
export type PrescriptionRow = Prisma.PrescriptionGetPayload<{ include: typeof PRESCRIPTION_INCLUDE }>;

export type ItemData = Omit<Prisma.PrescriptionItemUncheckedCreateInput, 'prescription_id' | 'organization_id'>;
export type DiagnosisLink = { diagnosis_id: string; code: string | null; name: string; name_ar: string | null };

// ---- context ------------------------------------------------------------------------------------------------------------

export const findTimezone = async (organization_id: string): Promise<string> =>
  (await prisma.organization.findUnique({ where: { id: organization_id }, select: { timezone: true } }))?.timezone ?? 'UTC';

/** What the checks and the snapshots read of the patient (RX7, RX9, RX11; phase 1b: the allergy status and pregnancy flag, RX21). */
export const findPatient = (id: string, organization_id: string) =>
  prisma.patient.findFirst({
    where: { id, organization_id },
    select: {
      id: true, status: true, date_of_birth: true, gender: true, preferred_language: true, allergies: true, chronic_conditions: true, current_medications: true,
      allergy_status: true, pregnancy_status: true, pregnancy_status_on: true,
    },
  });
export type PatientRow = NonNullable<Awaited<ReturnType<typeof findPatient>>>;

/** The patient's current coverage with its insurer (RX7 snapshot, RX9 expired card). */
export const findCurrentCoverage = (patient_id: string, organization_id: string) =>
  prisma.patientCoverage.findFirst({
    where: { patient_id, organization_id, is_current: true },
    select: {
      file_type: true, member_number: true, policy_number: true, policy_name: true, card_expiry: true,
      insurance_company: { select: { id: true, name: true, name_ar: true } },
    },
  });
export type CoverageRow = NonNullable<Awaited<ReturnType<typeof findCurrentCoverage>>>;

/** RX3: whether the signed-in member may issue (provider, licence) and what the print says of them. */
export const findUser = (id: string, organization_id: string) =>
  prisma.user.findFirst({ where: { id, organization_id }, select: { ...NAME_SELECT, is_provider: true, license_number: true, specialty: true } });

/**
 * RX15: what the print's letterhead and patient box say — the clinic (names, licence, paper size), the visit's branch (address,
 * phone) and the patient (names, file number, age, gender, ID). Read with the prescription: a doctor holds no Organization Read.
 */
export const findLetterhead = (organization_id: string, branch_id: string, patient_id: string) =>
  Promise.all([
    prisma.organization.findUnique({
      where: { id: organization_id },
      select: { id: true, name: true, name_ar: true, license_number: true, phone: true, prescription_paper_size: true, logo: true },
    }),
    prisma.branch.findFirst({ where: { id: branch_id, organization_id }, select: { id: true, name: true, name_ar: true, address: true, city: true, phone: true } }),
    prisma.patient.findFirst({
      where: { id: patient_id, organization_id },
      select: {
        id: true, patient_number: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true, date_of_birth: true, gender: true,
        national_id: true, national_id_type: true, allergies: true, allergy_status: true,
      },
    }),
  ]);

/** RX5: the visit's live diagnosis-kind findings. */
export const findVisitDiagnoses = (encounter_id: string, organization_id: string) =>
  prisma.diagnosis.findMany({
    where: { encounter_id, organization_id, deleted_at: null, kind: 'diagnosis' },
    select: { id: true, code: true, name: true, name_ar: true, type: true, certainty: true },
    orderBy: { created_at: 'asc' },
  });

/** RX9: the patient's issued prescriptions since `since` with their lines (running courses are worked out by the service). */
export const findIssuedSince = (patient_id: string, organization_id: string, since: Date) =>
  prisma.prescription.findMany({
    where: { patient_id, organization_id, status: 'issued', deleted_at: null, issued_at: { gte: since } },
    select: { id: true, number: true, issued_at: true, items: { select: { generic_name: true, safety_classes: true, frequency: true, duration_days: true } } },
  });

// ---- reads --------------------------------------------------------------------------------------------------------------

export const findById = (id: string, organization_id: string) =>
  prisma.prescription.findFirst({ where: { id, organization_id, deleted_at: null }, include: PRESCRIPTION_INCLUDE });

export const listByEncounter = (encounter_id: string, organization_id: string) =>
  prisma.prescription.findMany({ where: { encounter_id, organization_id, deleted_at: null }, include: PRESCRIPTION_INCLUDE, orderBy: { created_at: 'asc' } });

/** RX20: the patient's issued and cancelled prescriptions, newest first. */
export const listByPatient = (patient_id: string, organization_id: string, take: number) =>
  prisma.prescription.findMany({
    where: { patient_id, organization_id, deleted_at: null, status: { in: ['issued', 'cancelled'] } },
    include: PRESCRIPTION_INCLUDE,
    orderBy: [{ issued_at: 'desc' }, { id: 'desc' }],
    take,
  });

// ---- phase 1b ---------------------------------------------------------------------------------------------------------

/**
 * RX20 (the hub's *Recent prescriptions*): the patient's last issued or cancelled prescriptions with what the card shows — the
 * number, state, day, visit, prescriber and drugs.
 */
export const recentForPatient = (patient_id: string, organization_id: string, take: number) =>
  prisma.prescription.findMany({
    where: { patient_id, organization_id, deleted_at: null, status: { in: ['issued', 'cancelled'] } },
    select: {
      id: true, number: true, status: true, issued_at: true, encounter_id: true, branch_id: true,
      prescriber: { select: NAME_SELECT },
      items: { select: { generic_name: true, strength: true, form: true }, orderBy: { position: 'asc' } },
    },
    orderBy: [{ issued_at: 'desc' }, { id: 'desc' }],
    take,
  });

/** RX20 *Repeat*: the patient's in-progress visits (the reader's own first when `provider_id` is given). */
export const openVisitsOfPatient = (patient_id: string, organization_id: string, provider_id: string | null) =>
  prisma.encounter.findMany({
    where: { patient_id, organization_id, status: 'in_progress', ...(provider_id ? { provider_id } : {}) },
    select: { id: true, branch_id: true, encounter_number: true, provider_id: true },
    orderBy: { start_time: 'desc' },
    take: 5,
  });

/**
 * RX16 / the Today chip *Prescription ready*: the issued prescriptions of these visits (the board's cards), oldest first — what
 * the front desk prints and sends.
 */
export const issuedForEncounters = (encounter_ids: readonly string[], organization_id: string) =>
  encounter_ids.length === 0
    ? Promise.resolve([] as { id: string; number: string | null; encounter_id: string; issued_at: Date | null }[])
    : prisma.prescription.findMany({
        where: { encounter_id: { in: [...encounter_ids] }, organization_id, status: 'issued', deleted_at: null },
        select: { id: true, number: true, encounter_id: true, issued_at: true },
        orderBy: [{ issued_at: 'asc' }, { id: 'asc' }],
      });

// ---- writes -------------------------------------------------------------------------------------------------------------

type Tx = Prisma.TransactionClient;
type AuthorizeEpisodeWrite = (tx: Tx) => Promise<void>;

const authorizeEpisodeWrite = async (tx: Tx, encounterId: string, authorize?: AuthorizeEpisodeWrite) => {
  if (!authorize) return;
  if (!(await lockCareEpisodeForEncounter(tx, encounterId))) {
    // The responsibility guard returns the stable assignment-required error in strict mode.
    await authorize(tx);
    return;
  }
  await authorize(tx);
};

const writeLines = async (tx: Tx, organization_id: string, prescription_id: string, items: readonly ItemData[] | null, diagnoses: readonly DiagnosisLink[] | null) => {
  if (items) {
    await tx.prescriptionItem.deleteMany({ where: { prescription_id, organization_id } });
    if (items.length > 0) await tx.prescriptionItem.createMany({ data: items.map((item) => ({ ...item, prescription_id, organization_id })) });
  }
  if (diagnoses) {
    await tx.prescriptionDiagnosis.deleteMany({ where: { prescription_id, organization_id } });
    if (diagnoses.length > 0) await tx.prescriptionDiagnosis.createMany({ data: diagnoses.map((d) => ({ ...d, prescription_id, organization_id })) });
  }
};

/** A new draft with its lines and diagnoses, in one transaction. */
export const createDraft = (
  organization_id: string,
  data: Omit<Prisma.PrescriptionUncheckedCreateInput, 'organization_id'>,
  items: readonly ItemData[],
  diagnoses: readonly DiagnosisLink[],
  authorize?: AuthorizeEpisodeWrite,
) =>
  prisma.$transaction(async (tx) => {
    await authorizeEpisodeWrite(tx, data.encounter_id, authorize);
    const created = await tx.prescription.create({ data: { ...data, organization_id }, select: { id: true } });
    await writeLines(tx, organization_id, created.id, items, diagnoses);
    return tx.prescription.findUniqueOrThrow({ where: { id: created.id }, include: PRESCRIPTION_INCLUDE });
  });

/**
 * RX8: a draft's edit — compare-and-set on the status and the version the editor saw (`updated_at`); `items` / `diagnoses`
 * replace the lists when given. `null` = the draft changed (or left draft) first.
 */
export const updateDraft = (
  id: string,
  organization_id: string,
  expectedUpdatedAt: Date,
  data: Prisma.PrescriptionUncheckedUpdateManyInput,
  items: readonly ItemData[] | null,
  diagnoses: readonly DiagnosisLink[] | null,
  encounterId: string,
  authorize?: AuthorizeEpisodeWrite,
) =>
  prisma.$transaction(async (tx) => {
    await authorizeEpisodeWrite(tx, encounterId, authorize);
    const claimed = await tx.prescription.updateMany({
      where: { id, organization_id, status: 'draft', deleted_at: null, updated_at: expectedUpdatedAt },
      data: { ...data, updated_at: new Date() },
    });
    if (claimed.count !== 1) return null;
    await writeLines(tx, organization_id, id, items, diagnoses);
    return tx.prescription.findUniqueOrThrow({ where: { id }, include: PRESCRIPTION_INCLUDE });
  });

/** RX5: links whose finding was removed leave a draft (at issue). */
export const dropRemovedDiagnoses = (prescription_id: string, organization_id: string) =>
  prisma.prescriptionDiagnosis.deleteMany({ where: { prescription_id, organization_id, diagnosis: { deleted_at: { not: null } } } });

/**
 * RX7: issue — first the compare-and-set (the draft, at the version the issuer saw when given: two tabs cannot both pass,
 * the second waits on the row and then finds it issued), then the yearly number in the same transaction (a lost race takes
 * none), then the snapshots. `null` = it was not a draft any more (or changed) — 409 `stale_update`.
 */
export const issue = (
  id: string,
  organization_id: string,
  expectedUpdatedAt: Date | null,
  sequenceName: string,
  numberOf: (value: number) => string,
  data: Omit<Prisma.PrescriptionUncheckedUpdateManyInput, 'status' | 'number'>,
  encounterId: string,
  authorize?: AuthorizeEpisodeWrite,
) =>
  prisma.$transaction(async (tx) => {
    await authorizeEpisodeWrite(tx, encounterId, authorize);
    await tx.prescriptionDiagnosis.deleteMany({
      where: { prescription_id: id, organization_id, diagnosis: { deleted_at: { not: null } } },
    });
    const claimed = await tx.prescription.updateMany({
      where: { id, organization_id, status: 'draft', deleted_at: null, ...(expectedUpdatedAt ? { updated_at: expectedUpdatedAt } : {}) },
      data: { updated_at: new Date() },
    });
    if (claimed.count !== 1) return null;
    const number = numberOf(await nextSequenceTx(tx, organization_id, sequenceName));
    await tx.prescription.update({ where: { id }, data: { ...data, status: 'issued', number } });
    return tx.prescription.findUniqueOrThrow({ where: { id }, include: PRESCRIPTION_INCLUDE });
  });

/** RX8: issued → cancelled with who, when and why; `false` when it was not issued any more. */
export const cancel = async (
  id: string,
  organization_id: string,
  cancelled_by: string,
  cancel_reason: string,
  encounterId: string,
  authorize?: AuthorizeEpisodeWrite,
): Promise<boolean> => prisma.$transaction(async (tx) => {
    await authorizeEpisodeWrite(tx, encounterId, authorize);
    return (
      await tx.prescription.updateMany({
      where: { id, organization_id, status: 'issued' },
      data: { status: 'cancelled', cancelled_at: new Date(), cancelled_by, cancel_reason },
      })
    ).count === 1;
  });

/** RX8 *Correct*: the cancel and the draft copy linked by `supersedes_id`, in one transaction; `null` when it was not issued. */
export const correct = (
  id: string,
  organization_id: string,
  cancelled_by: string,
  cancel_reason: string,
  draft: Omit<Prisma.PrescriptionUncheckedCreateInput, 'organization_id'>,
  items: readonly ItemData[],
  diagnoses: readonly DiagnosisLink[],
  authorize?: AuthorizeEpisodeWrite,
) =>
  prisma.$transaction(async (tx) => {
    await authorizeEpisodeWrite(tx, draft.encounter_id, authorize);
    const cancelled = await tx.prescription.updateMany({
      where: { id, organization_id, status: 'issued' },
      data: { status: 'cancelled', cancelled_at: new Date(), cancelled_by, cancel_reason },
    });
    if (cancelled.count !== 1) return null;
    const created = await tx.prescription.create({ data: { ...draft, organization_id, supersedes_id: id }, select: { id: true } });
    await writeLines(tx, organization_id, created.id, items, diagnoses);
    const [old, copy] = await Promise.all([
      tx.prescription.findUniqueOrThrow({ where: { id }, include: PRESCRIPTION_INCLUDE }),
      tx.prescription.findUniqueOrThrow({ where: { id: created.id }, include: PRESCRIPTION_INCLUDE }),
    ]);
    return { cancelled: old, draft: copy };
  });

/** RX8: a draft is discarded (soft); `false` when it was not a live draft. */
export const discard = async (
  id: string,
  organization_id: string,
  encounterId: string,
  authorize?: AuthorizeEpisodeWrite,
): Promise<boolean> => prisma.$transaction(async (tx) => {
  await authorizeEpisodeWrite(tx, encounterId, authorize);
  return (await tx.prescription.updateMany({ where: { id, organization_id, status: 'draft', deleted_at: null }, data: { deleted_at: new Date() } })).count === 1;
});

/** §21 Prescriptions 2: the visit was cancelled — its drafts are discarded; the ids discarded are answered (for the audit). */
export const discardDraftsOfEncounter = async (encounter_id: string, organization_id: string): Promise<string[]> => {
  const drafts = await prisma.prescription.findMany({ where: { encounter_id, organization_id, status: 'draft', deleted_at: null }, select: { id: true } });
  if (drafts.length === 0) return [];
  await prisma.prescription.updateMany({ where: { id: { in: drafts.map((d) => d.id) }, organization_id, status: 'draft' }, data: { deleted_at: new Date() } });
  return drafts.map((d) => d.id);
};

// ---- timeline -----------------------------------------------------------------------------------------------------------

/** RX20: the patient's issued and cancelled prescriptions for the timeline, newest first, before the page cursor. */
export const timelineRows = (patient_id: string, organization_id: string, page: TimelinePage) => {
  const before = beforeTimestamp<Prisma.PrescriptionWhereInput>('issued_at', 'prescription', page);
  return prisma.prescription.findMany({
    where: { patient_id, organization_id, deleted_at: null, status: { in: ['issued', 'cancelled'] }, ...before },
    select: {
      id: true, number: true, status: true, issued_at: true, cancel_reason: true,
      prescriber: { select: { id: true, first_name: true, last_name: true } },
      items: { select: { generic_name: true }, orderBy: { position: 'asc' } },
    },
    orderBy: [{ issued_at: 'desc' }, { id: 'desc' }],
    take: page.limit,
  });
};
