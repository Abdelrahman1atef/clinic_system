// 034: cross-organisation reads of the lifecycle job and the console (the audited bypass client — modules/platform-*/).
// The audited bypass client: its queries are NOT filtered by the row-level policies, which is why it is not named `prisma` here.
import { bypassDb as bypassPrisma } from '../../config/db-bypass';

/**
 * 034 (MVP v1.30 §25 part 4): what the daily lifecycle job and the operator console read across clinics — export and
 * deletion bookkeeping, domain states, restore drills. Never clinic content.
 */

/** The organisation an export belongs to (the queued job carries only the export id). */
export const exportOwner = async (exportId: string): Promise<string | null> =>
  (await bypassPrisma.tenantExport.findUnique({ where: { id: exportId }, select: { organization_id: true } }))?.organization_id ?? null;

/** Ready exports whose link time is over, and archives older than the keep time that are still stored. */
export const exportsToExpire = (now: Date) =>
  bypassPrisma.tenantExport.findMany({ where: { status: 'ready', expires_at: { lt: now } }, select: { id: true, organization_id: true } });

/** Exports still queued or preparing since before `before` — their job was lost (a restart, a lost queue hand-off). */
export const staleExports = (before: Date) =>
  bypassPrisma.tenantExport.findMany({ where: { status: { in: ['queued', 'preparing'] }, created_at: { lt: before } }, select: { id: true, organization_id: true } });

export const archivesToRemove = (before: Date) =>
  bypassPrisma.tenantExport.findMany({
    where: { removed_at: null, storage_key: { not: null }, ready_at: { lt: before } },
    select: { id: true, organization_id: true, storage_key: true },
  });

/** Confirmed deletions whose day has come, and runs to resume (§25 L9). */
export const deletionsDue = (today: Date) =>
  bypassPrisma.tenantDeletion.findMany({ where: { status: { in: ['confirmed', 'running'] }, scheduled_for: { lte: today } }, select: { id: true, organization_id: true } });

/** Open deletions scheduled between two days (the 30 / 7 / 1-day reminders, caught up after a missed run — §25 L8). */
export const deletionsBetween = (from: Date, to: Date) =>
  bypassPrisma.tenantDeletion.findMany({
    where: { status: { in: ['scheduled', 'confirmed'] }, scheduled_for: { gte: from, lte: to } },
    select: { id: true, organization_id: true, scheduled_for: true },
  });

/** Open data-subject requests due between two days (the 7-day reminder, also for one recorded late) — §25 L11. */
export const dataRequestsDueBetween = (from: Date, to: Date) =>
  bypassPrisma.dataSubjectRequest.findMany({
    where: { status: { in: ['received', 'in_progress'] }, due_at: { gte: from, lte: to } },
    select: { id: true, organization_id: true, due_at: true },
  });

export const dataRequestsOverdue = (today: Date) =>
  bypassPrisma.dataSubjectRequest.findMany({ where: { status: { in: ['received', 'in_progress'] }, due_at: { lt: today } }, select: { id: true, organization_id: true, due_at: true } });

/** The facts the console's *Data* tab needs about a clinic: its address name, status and when it was cancelled. */
export const tenantFacts = (organization_id: string) =>
  bypassPrisma.organization.findUnique({ where: { id: organization_id }, select: { id: true, slug: true, status: true, status_changed_at: true, deleted_at: true } });

/** Open data-subject requests of a clinic, and how many are overdue (counts only — never the requests). */
export const dataRequestCounts = async (organization_id: string, today: Date) => {
  const [open, overdue] = await Promise.all([
    bypassPrisma.dataSubjectRequest.count({ where: { organization_id, status: { in: ['received', 'in_progress'] } } }),
    bypassPrisma.dataSubjectRequest.count({ where: { organization_id, status: { in: ['received', 'in_progress'] }, due_at: { lt: today } } }),
  ]);
  return { open, overdue };
};

// ---- restore drills (§25 L19) -------------------------------------------------------------------------------------------------

export const restoreDrills = () => bypassPrisma.restoreDrill.findMany({ orderBy: [{ performed_on: 'desc' }, { created_at: 'desc' }], take: 20 });

export const lastPassedDrill = () => bypassPrisma.restoreDrill.findFirst({ where: { result: 'passed' }, orderBy: { performed_on: 'desc' } });

export const createRestoreDrill = (data: { performed_on: Date; duration_minutes: number; result: 'passed' | 'failed'; notes: string | null; recorded_by_admin_id: string }) =>
  bypassPrisma.restoreDrill.create({ data });

/** A clinic's exports as the console sees them (no storage key, no download). */
export const exportsOf = (organization_id: string) =>
  bypassPrisma.tenantExport.findMany({
    where: { organization_id },
    orderBy: { created_at: 'desc' },
    take: 20,
    select: { id: true, status: true, progress: true, size_bytes: true, requested_by_user_id: true, requested_by_admin_id: true, created_at: true, ready_at: true, expires_at: true, removed_at: true, download_count: true, last_downloaded_at: true, error: true },
  });
