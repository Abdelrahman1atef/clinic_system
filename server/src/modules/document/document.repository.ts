import { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { beforeTimestamp, type TimelinePage } from '../../shared/timeline-page';
import { DTO_INCLUDE, type ArchivedFilter, type DocumentCategory } from './document.constants';

/** The only file touching Prisma for documents (constitution VI). */

export interface Viewer {
  id: string;
  organization_id: string;
  branch_id: string;
  isApprover: boolean;
  canSeePrivate: boolean;
}

/** Research R6 — the privacy filter applied to every read. */
export const privacyWhere = (viewer: Viewer): Prisma.DocumentWhereInput =>
  viewer.canSeePrivate ? {} : { is_private: false };

export const findViewerUser = (id: string, organization_id: string) =>
  prisma.user.findFirst({ where: { id, organization_id }, select: { is_provider: true } });

export const findPatient = (id: string, organization_id: string) =>
  prisma.patient.findFirst({ where: { id, branch: { organization_id } } });

export const findEncounter = (id: string, organization_id: string) =>
  prisma.encounter.findFirst({
    where: { id, branch: { organization_id } },
    select: { id: true, patient_id: true, status: true, encounter_number: true, encounter_date: true },
  });

export const findById = (id: string, organization_id: string, viewer: Viewer) =>
  prisma.document.findFirst({
    where: { id, patient: { branch: { organization_id } }, ...privacyWhere(viewer) },
    include: DTO_INCLUDE,
  });

export interface CreateDocumentInput {
  id: string;
  branch_id: string;
  patient_id: string;
  encounter_id?: string | null;
  uploaded_by: string;
  file_name: string;
  file_path: string;
  file_size: number;
  mime_type: string;
  category: DocumentCategory;
  title?: string | null;
  description?: string | null;
  tooth_numbers: number[];
  is_private: boolean;
}

type AuthorizeEpisodeWrite = (tx: Prisma.TransactionClient) => Promise<void>;

export const create = (data: CreateDocumentInput, authorize?: AuthorizeEpisodeWrite) =>
  prisma.$transaction(async (tx) => {
    await authorize?.(tx);
    return tx.document.create({ data, include: DTO_INCLUDE });
  });

export interface UpdateDocumentInput {
  category?: DocumentCategory;
  title?: string | null;
  description?: string | null;
  tooth_numbers?: number[];
  is_private?: boolean;
  encounter_id?: string | null;
}

export const update = (id: string, data: UpdateDocumentInput, authorize?: AuthorizeEpisodeWrite) =>
  prisma.$transaction(async (tx) => {
    await authorize?.(tx);
    return tx.document.update({ where: { id }, data, include: DTO_INCLUDE });
  });

export const archive = (id: string, archived_by: string, authorize?: AuthorizeEpisodeWrite) =>
  prisma.$transaction(async (tx) => {
    await authorize?.(tx);
    return tx.document.update({
      where: { id },
      data: { archived_at: new Date(), archived_by },
      include: DTO_INCLUDE,
    });
  });

export const restore = (id: string, authorize?: AuthorizeEpisodeWrite) =>
  prisma.$transaction(async (tx) => {
    await authorize?.(tx);
    return tx.document.update({
      where: { id },
      data: { archived_at: null, archived_by: null },
      include: DTO_INCLUDE,
    });
  });

export interface ListFilters {
  category?: DocumentCategory;
  encounter_id?: string;
  tooth?: number;
  archived: ArchivedFilter;
}

const archivedWhere = (archived: ArchivedFilter): Prisma.DocumentWhereInput => {
  if (archived === 'only') return { archived_at: { not: null } };
  if (archived === 'include') return {};
  return { archived_at: null };
};

const listWhere = (patient_id: string, filters: ListFilters, viewer: Viewer): Prisma.DocumentWhereInput => ({
  patient_id,
  ...privacyWhere(viewer),
  ...archivedWhere(filters.archived),
  ...(filters.category ? { category: filters.category } : {}),
  ...(filters.encounter_id ? { encounter_id: filters.encounter_id } : {}),
  ...(filters.tooth !== undefined ? { tooth_numbers: { has: filters.tooth } } : {}),
});

export const list = (patient_id: string, filters: ListFilters, viewer: Viewer, skip: number, take: number) =>
  prisma.document.findMany({
    where: listWhere(patient_id, filters, viewer),
    include: DTO_INCLUDE,
    orderBy: { created_at: 'desc' },
    skip,
    take,
  });

export const count = (patient_id: string, filters: ListFilters, viewer: Viewer) =>
  prisma.document.count({ where: listWhere(patient_id, filters, viewer) });

/** 015 R17: the tooth numbers of the patient's live X-rays and photos, under the viewer's privacy filter. */
export const toothTagged = (patient_id: string, viewer: Viewer) =>
  prisma.document.findMany({
    where: { patient_id, category: { in: ['xray', 'photo'] }, archived_at: null, ...privacyWhere(viewer) },
    select: { tooth_numbers: true },
  });

export const findForDownload = (id: string, organization_id: string, viewer: Viewer) =>
  prisma.document.findFirst({
    where: { id, patient: { branch: { organization_id } }, ...privacyWhere(viewer) },
    select: { file_path: true, file_name: true, mime_type: true, file_size: true },
  });

export const findForTimeline = (patient_id: string, organization_id: string, viewer: Viewer, page: TimelinePage) =>
  prisma.document.findMany({
    where: {
      patient_id,
      patient: { branch: { organization_id } },
      archived_at: null,
      ...privacyWhere(viewer),
      ...beforeTimestamp<Prisma.DocumentWhereInput>('created_at', 'document', page),
    },
    include: DTO_INCLUDE,
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
    take: page.limit,
  });

/** 021 tooth history: the documents tagged with any of these teeth that the viewer may see — archived ones too (marked). */
export const findTaggedWithTeeth = (patient_id: string, organization_id: string, viewer: Viewer, teeth: readonly number[]) =>
  prisma.document.findMany({
    where: { patient_id, patient: { branch: { organization_id } }, tooth_numbers: { hasSome: [...teeth] }, ...privacyWhere(viewer) },
    select: { id: true, title: true, file_name: true, category: true, mime_type: true, is_private: true, archived_at: true, tooth_numbers: true, created_at: true },
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
  });

/** 021 hub summary: the patient's most recent documents the viewer may see (§16 rule 8), archived ones left out. */
export const findRecent = (patient_id: string, organization_id: string, viewer: Viewer, take: number) =>
  prisma.document.findMany({
    where: { patient_id, patient: { branch: { organization_id } }, archived_at: null, ...privacyWhere(viewer) },
    select: { id: true, title: true, file_name: true, category: true, mime_type: true, created_at: true },
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
    take,
  });
