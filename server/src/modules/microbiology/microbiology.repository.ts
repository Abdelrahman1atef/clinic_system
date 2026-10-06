import type { Prisma } from '@prisma/client';
import prisma from '../../config/db';

/** The only file touching Prisma for microbiology samples (constitution VI). */

const NAME_SELECT = { id: true, first_name: true, last_name: true } as const;

export const SAMPLE_INCLUDE = {
  recorder: { select: NAME_SELECT },
} satisfies Prisma.MicrobiologySampleInclude;

export type SampleRow = Prisma.MicrobiologySampleGetPayload<{ include: typeof SAMPLE_INCLUDE }>;

export const findPatient = (id: string, organization_id: string) =>
  prisma.patient.findFirst({ where: { id, branch: { organization_id } }, select: { id: true, branch_id: true } });

/** The branch's calendar day is read in its organisation's time zone (same rule as 020's intake). */
export const findBranchTimezone = async (branch_id: string): Promise<string> => {
  const branch = await prisma.branch.findUnique({ where: { id: branch_id }, select: { organization: { select: { timezone: true } } } });
  return branch?.organization.timezone ?? 'UTC';
};

export const findById = (id: string, organization_id: string) =>
  prisma.microbiologySample.findFirst({
    where: { id, deleted_at: null, branch: { organization_id } },
    include: SAMPLE_INCLUDE,
  });

export const listForPatient = (patient_id: string, organization_id: string) =>
  prisma.microbiologySample.findMany({
    where: { patient_id, deleted_at: null, branch: { organization_id } },
    include: SAMPLE_INCLUDE,
    orderBy: [{ sample_date: 'desc' }, { created_at: 'desc' }],
  });

export const create = (data: Prisma.MicrobiologySampleUncheckedCreateInput) =>
  prisma.microbiologySample.create({ data, include: SAMPLE_INCLUDE });

export const update = (id: string, data: Prisma.MicrobiologySampleUncheckedUpdateInput) =>
  prisma.microbiologySample.update({ where: { id }, data, include: SAMPLE_INCLUDE });

export const softDelete = (id: string) =>
  prisma.microbiologySample.update({ where: { id }, data: { deleted_at: new Date() }, include: SAMPLE_INCLUDE });
