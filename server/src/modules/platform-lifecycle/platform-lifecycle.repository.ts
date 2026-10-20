// 034: cross-organisation reads of the lifecycle job and the console (the audited bypass client — modules/platform-*/).
import prisma from '../../config/db-bypass';

/**
 * 034 (MVP v1.30 §25 part 4): what the daily lifecycle job and the operator console read across clinics — export and
 * deletion bookkeeping, domain states, restore drills. Never clinic content.
 */

/** The organisation an export belongs to (the queued job carries only the export id). */
export const exportOwner = async (exportId: string): Promise<string | null> =>
  (await prisma.tenantExport.findUnique({ where: { id: exportId }, select: { organization_id: true } }))?.organization_id ?? null;

/** Ready exports whose link time is over, and archives older than the keep time that are still stored. */
export const exportsToExpire = (now: Date) =>
  prisma.tenantExport.findMany({ where: { status: 'ready', expires_at: { lt: now } }, select: { id: true, organization_id: true } });

export const archivesToRemove = (before: Date) =>
  prisma.tenantExport.findMany({
    where: { removed_at: null, storage_key: { not: null }, ready_at: { lt: before } },
    select: { id: true, organization_id: true, storage_key: true },
  });

/** A clinic's exports as the console sees them (no storage key, no download). */
export const exportsOf = (organization_id: string) =>
  prisma.tenantExport.findMany({
    where: { organization_id },
    orderBy: { created_at: 'desc' },
    take: 20,
    select: { id: true, status: true, progress: true, size_bytes: true, requested_by_user_id: true, requested_by_admin_id: true, created_at: true, ready_at: true, expires_at: true, removed_at: true, download_count: true, last_downloaded_at: true, error: true },
  });
