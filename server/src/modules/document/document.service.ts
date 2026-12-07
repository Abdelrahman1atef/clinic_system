import { randomUUID } from 'crypto';
import type { AuthUser } from '../../middleware/auth.middleware';
import type { Prisma } from '@prisma/client';
import * as permissionService from '../permission/permission.service';
import * as limitService from '../limit/limit.service';
import * as repo from './document.repository';
import { detectFileType } from '../../shared/file-signature';
import { storage, documentKey } from '../../shared/storage';
import { PREVIEWABLE_MIME } from '../../shared/file-signature';
import { notFound, forbidden, conflict, validationError, badRequest } from '../../shared/errors';
import { logger } from '../../config/logger';
import { TOOTH_CATEGORIES, type ArchivedFilter, type DocumentCategory } from './document.constants';
import { assertEncounterProviderResponsible } from '../care-episode/care-episode.policy';
import { lockCareEpisodesForEncounters } from '../care-episode/care-episode.lock';

export interface Viewer {
  id: string;
  organization_id: string;
  branch_id: string;
  isApprover: boolean;
  canSeePrivate: boolean;
}

/** Research R6 — providers and Owners/Admins may see and set privacy. */
export const viewerOf = async (user: AuthUser): Promise<Viewer> => {
  const [dbUser, isApprover] = await Promise.all([
    repo.findViewerUser(user.id, user.organization_id),
    permissionService.isApprover(user.id),
  ]);
  return {
    id: user.id,
    organization_id: user.organization_id,
    branch_id: user.branch_id,
    isApprover,
    canSeePrivate: !!dbUser?.is_provider || isApprover,
  };
};

type DocumentRow = Awaited<ReturnType<typeof repo.findById>>;

const authorizeLinkedEpisodes = (encounterIds: readonly string[], viewer: Viewer) => async (tx: Prisma.TransactionClient) => {
  const ids = [...new Set(encounterIds.filter(Boolean))];
  await lockCareEpisodesForEncounters(tx, viewer.organization_id, ids);
  for (const id of ids) await assertEncounterProviderResponsible(id, viewer, tx);
};

/** [data-model.md → DocumentDto] — never exposes `file_path`. */
export const toDto = (row: NonNullable<DocumentRow>) => ({
  id: row.id,
  patient_id: row.patient_id,
  branch_id: row.branch_id,
  encounter_id: row.encounter_id,
  uploaded_by: row.uploaded_by,
  file_name: row.file_name,
  file_size: row.file_size,
  mime_type: row.mime_type,
  category: row.category,
  title: row.title,
  description: row.description,
  tooth_numbers: row.tooth_numbers,
  is_private: row.is_private,
  archived_at: row.archived_at,
  archived_by: row.archived_by,
  created_at: row.created_at,
  updated_at: row.updated_at,
  uploader: row.uploader,
  archiver: row.archiver,
  encounter: row.encounter,
  previewable: PREVIEWABLE_MIME.includes(row.mime_type),
});

const sortUniqueTeeth = (teeth: number[] | undefined): number[] =>
  teeth ? [...new Set(teeth)].sort((a, b) => a - b) : [];

/** Research R12 — same patient, not cancelled. */
const assertEncounter = async (encounterId: string, patientId: string, organizationId: string) => {
  const encounter = await repo.findEncounter(encounterId, organizationId);
  if (!encounter || encounter.patient_id !== patientId) {
    throw validationError([{ field: 'encounter_id', key: 'errors.document_encounter_mismatch' }]);
  }
  if (encounter.status === 'cancelled') {
    throw validationError([{ field: 'encounter_id', key: 'errors.document_encounter_cancelled' }]);
  }
  return encounter;
};

export interface UploadInput {
  patient_id: string;
  category: DocumentCategory;
  title?: string | null;
  description?: string | null;
  encounter_id?: string | null;
  is_private?: boolean;
  tooth_numbers?: number[];
}

export const upload = async (
  input: UploadInput,
  file: { buffer: Buffer; originalname: string },
  viewer: Viewer
) => {
  const patient = await repo.findPatient(input.patient_id, viewer.organization_id);
  if (!patient) throw notFound('errors.patient_not_found');

  const teeth = sortUniqueTeeth(input.tooth_numbers);
  if (teeth.length > 0 && !TOOTH_CATEGORIES.includes(input.category)) {
    throw validationError([{ field: 'tooth_numbers', key: 'errors.document_teeth_not_allowed' }]);
  }

  if (input.is_private === true && !viewer.canSeePrivate) {
    throw forbidden('errors.document_private_forbidden');
  }

  if (input.encounter_id) {
    await assertEncounter(input.encounter_id, input.patient_id, viewer.organization_id);
  }

  if (file.buffer.length === 0) {
    throw badRequest('errors.document_empty');
  }
  const detected = detectFileType(file.buffer);
  if (!detected) {
    throw badRequest('errors.document_type_unsupported');
  }
  // 021 US13 (MVP §16 r15): a printed/saved report is filed as a PDF only.
  if (input.category === 'report' && detected.mime !== 'application/pdf') {
    throw validationError([{ field: 'file', key: 'errors.document_report_pdf_only' }]);
  }

  const id = randomUUID();
  // multer/busboy decode multipart headers as latin1; re-decode as UTF-8 so non-ASCII names
  // (e.g. Arabic) survive (spec edge case, SC-007 bilingual support).
  const decodedName = Buffer.from(file.originalname, 'latin1').toString('utf8');
  const fileName = decodedName.split(/[/\\]/).pop()!.slice(0, 255);
  const key = documentKey({
    organizationId: viewer.organization_id,
    patientId: input.patient_id,
    documentId: id,
    ext: detected.ext,
  });

  // 028 (P36): stored bytes count against the plan; the file is written only when it fits.
  return limitService.guard(viewer.organization_id, [{ kind: 'storage_bytes', add: file.buffer.length }], async () => {
    await storage().put(key, file.buffer, detected.mime);

    try {
      const row = await repo.create({
        id,
        branch_id: viewer.branch_id,
        patient_id: input.patient_id,
        encounter_id: input.encounter_id ?? null,
        uploaded_by: viewer.id,
        file_name: fileName,
        file_path: key,
        file_size: file.buffer.length,
        mime_type: detected.mime,
        category: input.category,
        title: input.title ?? null,
        description: input.description ?? null,
        tooth_numbers: teeth,
        is_private: input.is_private === true,
      }, input.encounter_id ? authorizeLinkedEpisodes([input.encounter_id], viewer) : undefined);
      return toDto(row);
    } catch (err) {
      await storage()
        .remove(key)
        .catch((removeErr) => logger.error('failed to remove orphaned document file', { key, error: (removeErr as Error).message }));
      throw err;
    }
  });
};

export interface ListQuery {
  category?: DocumentCategory;
  encounter_id?: string;
  tooth?: number;
  archived?: ArchivedFilter;
  skip?: number;
  take?: number;
}

export const listForPatient = async (patientId: string, query: ListQuery, viewer: Viewer) => {
  const patient = await repo.findPatient(patientId, viewer.organization_id);
  if (!patient) throw notFound('errors.patient_not_found');

  const filters = {
    category: query.category,
    encounter_id: query.encounter_id,
    tooth: query.tooth,
    archived: query.archived ?? 'exclude',
  };
  const skip = query.skip ?? 0;
  const take = query.take ?? 20;

  const [items, total] = await Promise.all([
    repo.list(patientId, filters, viewer, skip, take),
    repo.count(patientId, filters, viewer),
  ]);
  return { items: items.map(toDto), total, skip, take };
};

/** 015 R17 (S012-12): documents per tooth number for the dental-chart markers. */
export const toothCounts = async (patientId: string, viewer: Viewer) => {
  const patient = await repo.findPatient(patientId, viewer.organization_id);
  if (!patient) throw notFound('errors.patient_not_found');
  const counts: Record<string, number> = {};
  for (const row of await repo.toothTagged(patientId, viewer)) {
    for (const n of new Set(row.tooth_numbers)) counts[String(n)] = (counts[String(n)] ?? 0) + 1;
  }
  return { counts };
};

/** Cross-module lookup honouring the caller's privacy (015 R15) — null when not found or hidden. */
export const findVisible = (id: string, viewer: Viewer) => repo.findById(id, viewer.organization_id, viewer);

export const getOne = async (id: string, viewer: Viewer) => {
  const row = await repo.findById(id, viewer.organization_id, viewer);
  if (!row) throw notFound('errors.document_not_found');
  return toDto(row);
};

export const openFile = async (id: string, viewer: Viewer) => {
  const row = await repo.findForDownload(id, viewer.organization_id, viewer);
  if (!row) throw notFound('errors.document_not_found');
  const opened = await storage().open(row.file_path, { organizationId: viewer.organization_id });
  if (!opened) {
    logger.error('document file unavailable', { id, key: row.file_path });
    throw notFound('errors.document_file_unavailable');
  }
  return { stream: opened.stream, size: opened.size, mimeType: row.mime_type, fileName: row.file_name };
};

export interface UpdateInput {
  category?: DocumentCategory;
  title?: string | null;
  description?: string | null;
  tooth_numbers?: number[];
  is_private?: boolean;
  encounter_id?: string | null;
}

export const update = async (id: string, body: UpdateInput, viewer: Viewer) => {
  const row = await repo.findById(id, viewer.organization_id, viewer);
  if (!row) throw notFound('errors.document_not_found');
  if (row.archived_at) throw conflict('errors.document_archived');

  const resultingCategory = body.category ?? row.category;
  let teeth: number[] | undefined;
  if (body.tooth_numbers !== undefined) {
    teeth = sortUniqueTeeth(body.tooth_numbers);
    if (teeth.length > 0 && !TOOTH_CATEGORIES.includes(resultingCategory)) {
      throw validationError([{ field: 'tooth_numbers', key: 'errors.document_teeth_not_allowed' }]);
    }
  } else if (body.category && !TOOTH_CATEGORIES.includes(resultingCategory) && TOOTH_CATEGORIES.includes(row.category)) {
    // FR-007: moving away from xray/photo without sending teeth clears them.
    teeth = [];
  }

  if (body.is_private !== undefined && body.is_private !== row.is_private && !viewer.canSeePrivate) {
    throw forbidden('errors.document_private_forbidden');
  }

  if (body.encounter_id) {
    await assertEncounter(body.encounter_id, row.patient_id, viewer.organization_id);
  }

  const data: repo.UpdateDocumentInput = {};
  if (body.category !== undefined) data.category = body.category;
  if (body.title !== undefined) data.title = body.title;
  if (body.description !== undefined) data.description = body.description;
  if (teeth !== undefined) data.tooth_numbers = teeth;
  if (body.is_private !== undefined) data.is_private = body.is_private;
  if (body.encounter_id !== undefined) data.encounter_id = body.encounter_id;

  const affectedEpisodes = [row.encounter_id, body.encounter_id ?? null].filter((id): id is string => !!id);
  const updated = await repo.update(id, data, affectedEpisodes.length > 0 ? authorizeLinkedEpisodes(affectedEpisodes, viewer) : undefined);
  return toDto(updated);
};

const assertArchiveRights = (row: NonNullable<Awaited<ReturnType<typeof repo.findById>>>, viewer: Viewer) => {
  if (row.uploaded_by !== viewer.id && !viewer.isApprover) {
    throw forbidden('errors.document_archive_forbidden');
  }
};

export const archive = async (id: string, viewer: Viewer) => {
  const row = await repo.findById(id, viewer.organization_id, viewer);
  if (!row) throw notFound('errors.document_not_found');
  assertArchiveRights(row, viewer);
  if (row.archived_at) throw conflict('errors.document_archived');
  const updated = await repo.archive(id, viewer.id, row.encounter_id ? authorizeLinkedEpisodes([row.encounter_id], viewer) : undefined);
  return toDto(updated);
};

export const restore = async (id: string, viewer: Viewer) => {
  const row = await repo.findById(id, viewer.organization_id, viewer);
  if (!row) throw notFound('errors.document_not_found');
  assertArchiveRights(row, viewer);
  if (!row.archived_at) throw conflict('errors.document_not_archived');
  const updated = await repo.restore(id, row.encounter_id ? authorizeLinkedEpisodes([row.encounter_id], viewer) : undefined);
  return toDto(updated);
};
