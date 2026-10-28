import { Prisma } from '@prisma/client';
import prisma from '../../config/db';

/**
 * 053 phase 1b (MVP v1.51 §28 RX18): the only file touching Prisma for prescription sets (constitution VI). Every look-up names the
 * organisation (027 isolation by construction); row-level security is the second wall. Sets are soft-deleted.
 */

const SET_SELECT = {
  id: true, owner_user_id: true, name: true, name_ar: true, diagnosis_codes: true, items: true, seed_key: true, position: true, is_active: true,
  created_by: true, created_at: true, updated_at: true,
} satisfies Prisma.PrescriptionSetSelect;
export type SetRow = Prisma.PrescriptionSetGetPayload<{ select: typeof SET_SELECT }>;

const ORDER: Prisma.PrescriptionSetOrderByWithRelationInput[] = [{ position: 'asc' }, { name: 'asc' }, { created_at: 'asc' }];

/** RX18: the sets a prescriber may use — their own and the clinic's, active, not deleted. */
export const listUsable = (organization_id: string, user_id: string) =>
  prisma.prescriptionSet.findMany({
    where: { organization_id, deleted_at: null, is_active: true, OR: [{ owner_user_id: null }, { owner_user_id: user_id }] },
    select: SET_SELECT,
    orderBy: ORDER,
  });

/** The administration list: the clinic-wide sets, switched off ones too. */
export const listClinicWide = (organization_id: string) =>
  prisma.prescriptionSet.findMany({ where: { organization_id, deleted_at: null, owner_user_id: null }, select: SET_SELECT, orderBy: ORDER });

/** Scoped by organisation, so another clinic's id looks like a 404. */
export const findById = (id: string, organization_id: string) =>
  prisma.prescriptionSet.findFirst({ where: { id, organization_id, deleted_at: null }, select: SET_SELECT });

/** RX18: a prescriber keeps at most 50 sets of their own. */
export const countPersonal = (organization_id: string, owner_user_id: string) =>
  prisma.prescriptionSet.count({ where: { organization_id, owner_user_id, deleted_at: null } });

export const create = (data: Prisma.PrescriptionSetUncheckedCreateInput) => prisma.prescriptionSet.create({ data, select: SET_SELECT });

/** A live set's change; `null` when it was deleted first. */
export const update = async (id: string, organization_id: string, data: Prisma.PrescriptionSetUncheckedUpdateManyInput) => {
  const { count } = await prisma.prescriptionSet.updateMany({ where: { id, organization_id, deleted_at: null }, data: { ...data, updated_at: new Date() } });
  return count === 1 ? findById(id, organization_id) : null;
};

/** Soft delete; `false` when it was gone already. */
export const softDelete = async (id: string, organization_id: string): Promise<boolean> =>
  (await prisma.prescriptionSet.updateMany({ where: { id, organization_id, deleted_at: null }, data: { deleted_at: new Date() } })).count === 1;

/**
 * RX18: the visit's diagnosis codes (live diagnosis-kind findings) and its branch — the sets naming one of them come first. `null`
 * when the visit is not the organisation's.
 */
export const visitCodes = async (encounter_id: string, organization_id: string) => {
  const visit = await prisma.encounter.findFirst({ where: { id: encounter_id, organization_id }, select: { id: true, branch_id: true } });
  if (!visit) return null;
  const rows = await prisma.diagnosis.findMany({
    where: { encounter_id, organization_id, deleted_at: null, kind: 'diagnosis', code: { not: null } },
    select: { code: true },
  });
  return { branch_id: visit.branch_id, codes: rows.map((r) => r.code as string) };
};

export const existingSeedKeys = async (organization_id: string): Promise<Set<string>> => {
  const rows = await prisma.prescriptionSet.findMany({ where: { organization_id, seed_key: { not: null } }, select: { seed_key: true } });
  return new Set(rows.map((r) => r.seed_key as string));
};

/** Insert-only; a concurrent seed of the same organisation is absorbed by the unique `(organization_id, seed_key)`. */
export const createMany = (data: Prisma.PrescriptionSetCreateManyInput[]) => prisma.prescriptionSet.createMany({ data, skipDuplicates: true });
