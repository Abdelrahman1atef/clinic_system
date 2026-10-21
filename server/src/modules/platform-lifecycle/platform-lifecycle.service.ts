import { notFound, validationError } from '../../shared/errors';
import * as exportService from '../tenant-export/tenant-export.service';
import * as deletionService from '../tenant-deletion/tenant-deletion.service';
import * as domainService from '../tenant-domain/tenant-domain.service';
import * as repo from './platform-lifecycle.repository';

/**
 * 034 (MVP v1.30 §25 L2, L5–L7, L17, L19): the console's side of a clinic's data lifecycle — the *Data* tab (exports
 * without download, the deletion and its history, domains, open data requests by count), a whole-clinic export for the
 * Owners, scheduling and cancelling a deletion, disabling a domain, and the restore drills. Step-up is checked by the
 * routes; the platform audit log records every call (platform-audit.registry.ts).
 */
const DAY_MS = 24 * 60 * 60 * 1000;
export const DRILL_WARNING_DAYS = 90;

export interface Meta {
  ip_address: string | null;
  user_agent: string | null;
}

const dayOf = (at: Date) => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));

const facts = async (organization_id: string) => {
  const org = await repo.tenantFacts(organization_id);
  if (!org) throw notFound('errors.organization_not_found');
  return org;
};

export const dataOf = async (organization_id: string, now = new Date()) => {
  const org = await facts(organization_id);
  const [exports, deletions, domains, requests] = await Promise.all([
    repo.exportsOf(organization_id),
    deletionService.historyOf(organization_id),
    domainService.listFor(organization_id),
    repo.dataRequestCounts(organization_id, dayOf(now)),
  ]);
  const open = deletions.find((d) => d && ['scheduled', 'confirmed', 'running'].includes(d.status)) ?? null;
  return {
    slug: org.slug,
    status: org.status,
    deleted_at: org.deleted_at,
    retention_ends_at: org.status === 'cancelled' ? deletionService.retentionEnd(org.status_changed_at) : null,
    can_schedule_deletion: org.status === 'cancelled' && !open,
    deletion: open,
    deletion_history: deletions,
    // size_bytes is a BigInt column: JSON cannot carry it (an export's archive is far below 2^53 bytes).
    exports: exports.map((e) => ({ ...e, size_bytes: e.size_bytes === null ? null : Number(e.size_bytes), requested_by: e.requested_by_admin_id ? 'platform' : 'owner' })),
    domains,
    data_requests: requests,
  };
};

export const requestExport = async (organization_id: string, adminId: string, meta: Meta) => {
  const org = await facts(organization_id);
  if (org.status === 'deleted') throw notFound('errors.organization_not_found');
  return exportService.requestExport({ organization_id, user_id: null, admin_id: adminId }, meta);
};

export const scheduleDeletion = async (organization_id: string, input: { scheduled_for: string; reason: string }, adminId: string, meta: Meta) => {
  await facts(organization_id);
  return deletionService.schedule(organization_id, input, adminId, meta);
};

export const cancelDeletion = async (organization_id: string, reason: string, adminId: string, meta: Meta) => {
  await facts(organization_id);
  return deletionService.cancel(organization_id, reason, adminId, meta);
};

export const disableDomain = async (organization_id: string, domainId: string, adminId: string, meta: Meta) => {
  await facts(organization_id);
  return domainService.disableByOperator(organization_id, domainId, adminId, meta);
};

// ---- restore drills -------------------------------------------------------------------------------------------------------

export const drills = async (now = new Date()) => {
  const [rows, last] = await Promise.all([repo.restoreDrills(), repo.lastPassedDrill()]);
  const age = last ? Math.floor((dayOf(now).getTime() - dayOf(last.performed_on).getTime()) / DAY_MS) : null;
  return {
    drills: rows.map((r) => ({ ...r, performed_on: r.performed_on.toISOString().slice(0, 10) })),
    last_passed_on: last ? last.performed_on.toISOString().slice(0, 10) : null,
    overdue: age === null || age > DRILL_WARNING_DAYS,
    warning_days: DRILL_WARNING_DAYS,
  };
};

export const recordDrill = async (input: { performed_on: string; duration_minutes: number; result: 'passed' | 'failed'; notes?: string | null }, adminId: string, now = new Date()) => {
  const performed = dayOf(new Date(`${input.performed_on.slice(0, 10)}T00:00:00.000Z`));
  if (performed > dayOf(now)) throw validationError([{ field: 'performed_on', key: 'validation.future_date' }]);
  const row = await repo.createRestoreDrill({ performed_on: performed, duration_minutes: input.duration_minutes, result: input.result, notes: input.notes?.trim() || null, recorded_by_admin_id: adminId });
  return { ...row, performed_on: row.performed_on.toISOString().slice(0, 10) };
};
