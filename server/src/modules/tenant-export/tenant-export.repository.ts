import { Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { delegateOf, modelInfo } from '../../shared/tenant-tables';
import { isImageKey } from '../../shared/images';

/**
 * 034 (MVP v1.30 §25 L1–L4): the export's rows and the clinic data it copies. Every call runs inside the organisation's
 * context (`runAsOrganization`) through the application role, so row-level security applies to every read here.
 */
const ACTIVE = ['queued', 'preparing'] as const;

export const create = (data: { organization_id: string; requested_by_user_id?: string | null; requested_by_admin_id?: string | null }) =>
  prisma.tenantExport.create({ data });

export const findActive = (organization_id: string) =>
  prisma.tenantExport.findFirst({ where: { organization_id, status: { in: [...ACTIVE] } }, select: { id: true } });

/** Exports the clinic's Owners asked for since `since` (one the platform started for them does not count, §25 L2). */
export const countRequestedSince = (organization_id: string, since: Date) =>
  prisma.tenantExport.count({ where: { organization_id, requested_by_user_id: { not: null }, created_at: { gte: since } } });

export const list = (organization_id: string, take = 20) =>
  prisma.tenantExport.findMany({ where: { organization_id }, orderBy: { created_at: 'desc' }, take });

export const find = (organization_id: string, id: string) => prisma.tenantExport.findFirst({ where: { organization_id, id } });

export const update = (id: string, data: Prisma.TenantExportUpdateInput) => prisma.tenantExport.update({ where: { id }, data });

/** Whether the clinic ever downloaded an export (the deletion confirmation's copy, §25 L6). */
export const hasDownloaded = async (organization_id: string): Promise<boolean> =>
  (await prisma.tenantExport.count({ where: { organization_id, download_count: { gt: 0 } } })) > 0;

export const markDownloaded = (id: string, at: Date) =>
  prisma.tenantExport.update({ where: { id }, data: { last_downloaded_at: at, download_count: { increment: 1 } } });

// ---- what an export copies ------------------------------------------------------------------------------------------------

type Delegate = { findMany: (args: object) => Promise<Record<string, unknown>[]> };

const delegate = (model: string): Delegate => {
  const found = (prisma as unknown as Record<string, Delegate | undefined>)[delegateOf(model)];
  if (!found || typeof found.findMany !== 'function') throw new Error(`tenant-export: no Prisma delegate for ${model}`);
  return found;
};

/** A stable order for paging a table: its primary key (single or composite). */
const orderOf = (model: string): Record<string, 'asc'>[] => {
  const info = modelInfo(model);
  const keys = info.primaryKey?.fields ?? info.fields.filter((f) => f.isId).map((f) => f.name);
  return keys.map((key) => ({ [key]: 'asc' as const }));
};

/** Decimals as their plain text (`150.5`): an object would reach the CSV as the quoted JSON string `"150.5"`. */
const plainDecimals = (row: Record<string, unknown>) => {
  for (const [key, value] of Object.entries(row)) if (Prisma.Decimal.isDecimal(value)) row[key] = value.toString();
  return row;
};

/** One page of a table's rows for the organisation, only the given columns. */
export const pageOf = async (model: string, organization_id: string, columns: readonly string[], skip: number, take: number) => {
  const select = Object.fromEntries(columns.map((c) => [c, true]));
  const where = model === 'Organization' ? { id: organization_id } : { organization_id };
  return (await delegate(model).findMany({ where, select, orderBy: orderOf(model), skip, take })).map(plainDecimals);
};

/**
 * Every storage key the clinic's records hold (documents, patients' photos, staff avatars, the logo) — only keys under
 * the clinic's own prefixes: before v1.16 `logo` / `avatar` held free text, which is no file of this clinic (the
 * export would fail on it, and the deletion's files step would remove whatever it named).
 */
export const storageKeys = async (organization_id: string): Promise<string[]> => {
  const [documents, patients, users, organization] = await Promise.all([
    prisma.document.findMany({ where: { organization_id }, select: { file_path: true } }),
    prisma.patient.findMany({ where: { organization_id, photo_key: { not: null } }, select: { photo_key: true } }),
    prisma.user.findMany({ where: { organization_id, avatar: { not: null } }, select: { avatar: true } }),
    prisma.organization.findUnique({ where: { id: organization_id }, select: { logo: true } }),
  ]);
  const own = (key: string | null | undefined): key is string =>
    typeof key === 'string' && !key.includes('..') && (key.startsWith(`${organization_id}/`) || key.startsWith(`images/${organization_id}/`));
  return [
    ...documents.map((d) => d.file_path).filter(own),
    ...patients.map((p) => p.photo_key).filter(own),
    ...users.map((u) => u.avatar).filter((key) => isImageKey(key) && own(key)),
    ...[organization?.logo].filter((key) => isImageKey(key) && own(key)),
  ] as string[];
};

export const organizationBrief = (organization_id: string) =>
  prisma.organization.findUnique({ where: { id: organization_id }, select: { id: true, name: true, name_ar: true, slug: true, status: true } });

/** 063 (T057): the clinic's signed e-invoice documents, a page at a time (the cleared copy, when ZATCA returned one, is the one the buyer was given). */
export const einvoiceXmlPage = (organization_id: string, afterId: string | null, take: number) =>
  prisma.eInvoiceDocument.findMany({
    where: { organization_id },
    orderBy: { id: 'asc' },
    take,
    ...(afterId ? { cursor: { id: afterId }, skip: 1 } : {}),
    select: { id: true, icv: true, kind: true, xml: true, cleared_xml: true },
  });
