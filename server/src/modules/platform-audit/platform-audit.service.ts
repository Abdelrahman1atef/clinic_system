import type { PlatformAuditOutcome, PlatformRole, Prisma } from '@prisma/client';
import { platformHeaders, type CsvTranslate } from '../../shared/platform-csv';
import type { Response } from 'express';
import { logger } from '../../config/logger';
import { PLATFORM_AUDIT_READ_ALL } from '../../config/platform-permissions';
import { toCsv } from '../../shared/csv';
import * as repo from './platform-audit.repository';

/** One platform audit entry (MVP v1.22 §17 rule 8). `changes` never carries a secret, password or code. */
export interface PlatformAuditEntry {
  platform_admin_id?: string | null;
  role?: PlatformRole | null;
  action: string;
  target_type?: string | null;
  target_id?: string | null;
  organization_id?: string | null;
  reason?: string | null;
  outcome: PlatformAuditOutcome;
  changes?: Prisma.InputJsonValue | null;
  ip_address?: string | null;
  user_agent?: string | null;
}

const clip = (value: string | null | undefined, max: number): string | null => (value ? value.slice(0, max) : null);

/** Writes the entry; the caller awaits it only where the entry is the point (CLI), elsewhere failures are logged. */
export const record = async (entry: PlatformAuditEntry): Promise<void> => {
  try {
    await write(entry);
  } catch (err) {
    // A request about a clinic that does not exist (a mistyped id) still deserves its entry: keep it, with the id as
    // the target but no organisation link (the foreign key would refuse an unknown organisation).
    if (entry.organization_id && (err as { code?: string }).code === 'P2003') await write({ ...entry, organization_id: null });
    else throw err;
  }
};

const write = async (entry: PlatformAuditEntry): Promise<void> => {
  await repo.create({
    platform_admin_id: entry.platform_admin_id ?? null,
    role: entry.role ?? null,
    action: entry.action.slice(0, 80),
    target_type: clip(entry.target_type, 40),
    target_id: clip(entry.target_id, 80),
    organization_id: entry.organization_id ?? null,
    reason: clip(entry.reason, 500),
    outcome: entry.outcome,
    changes: entry.changes ?? undefined,
    ip_address: clip(entry.ip_address, 45),
    user_agent: clip(entry.user_agent, 500),
  });
};

const pending = new Set<Promise<unknown>>();

/** Fire-and-forget form for request paths: an audit failure is logged, never turned into a failed request. */
export const recordQuietly = (entry: PlatformAuditEntry): void => {
  const write = record(entry)
    .catch((err: unknown) => logger.error('Could not write a platform audit entry', { action: entry.action, error: (err as Error).message }))
    .finally(() => pending.delete(write));
  pending.add(write);
};

/** Resolves once every entry written by `recordQuietly` so far has been stored (graceful shutdown and tests). */
export const settle = async (): Promise<void> => {
  while (pending.size > 0) await Promise.all([...pending]);
};

// ---- what a handler tells the audit middleware ---------------------------------------------------------------------------

/** Set by a controller on `res.locals.platformAudit` to name what only the handler knows (the actor of a sign-in, a new id). */
export interface PlatformAuditContext {
  /** Overrides the registry's action name (the CSV form of a list is `audit.export`). */
  action?: string;
  platform_admin_id?: string | null;
  role?: PlatformRole | null;
  target_id?: string | null;
  target_type?: string | null;
  organization_id?: string | null;
  reason?: string | null;
  changes?: Record<string, unknown> | null;
}

export const setAuditContext = (res: Response, patch: PlatformAuditContext): void => {
  res.locals.platformAudit = { ...(res.locals.platformAudit as PlatformAuditContext | undefined), ...patch };
};

export const auditContextOf = (res: Response): PlatformAuditContext => (res.locals.platformAudit as PlatformAuditContext | undefined) ?? {};

// ---- reading ----------------------------------------------------------------------------------------------------------------

export interface ListQuery {
  admin?: string;
  organization?: string;
  action?: string;
  outcome?: PlatformAuditOutcome;
  from?: Date;
  to?: Date;
  page?: number;
  page_size?: number;
}

const DEFAULT_PAGE_SIZE = 50;
export const EXPORT_LIMIT = 10_000;

type Row = Awaited<ReturnType<typeof repo.findMany>>[number];

export const present = (row: Row) => ({
  id: row.id,
  created_at: row.created_at,
  admin: row.platform_admin ? { id: row.platform_admin.id, name: row.platform_admin.name } : null,
  role: row.role,
  action: row.action,
  target_type: row.target_type,
  target_id: row.target_id,
  organization: row.organization ? { id: row.organization.id, name: row.organization.name, slug: row.organization.slug } : null,
  reason: row.reason,
  outcome: row.outcome,
  changes: row.changes,
  ip_address: row.ip_address,
});

/** Owners read everything; support reads the entries about clinics plus their own (contracts/platform-matrix.md). */
const filtersFor = (viewer: { id: string; role: PlatformRole }, q: ListQuery): repo.AuditFilters => ({
  admin: q.admin,
  organization: q.organization,
  action: q.action,
  outcome: q.outcome,
  from: q.from,
  to: q.to,
  ...(PLATFORM_AUDIT_READ_ALL.includes(viewer.role) ? {} : { visibleToAdmin: viewer.id }),
});

export const list = async (viewer: { id: string; role: PlatformRole }, q: ListQuery) => {
  const page = Math.max(1, q.page ?? 1);
  const pageSize = Math.min(200, Math.max(1, q.page_size ?? DEFAULT_PAGE_SIZE));
  const filters = filtersFor(viewer, q);
  const [rows, total] = await Promise.all([repo.findMany(filters, (page - 1) * pageSize, pageSize), repo.count(filters)]);
  return { items: rows.map(present), total, page, page_size: pageSize };
};

export const exportCsv = async (viewer: { id: string; role: PlatformRole }, q: ListQuery, t?: CsvTranslate): Promise<Buffer> => {
  const rows = await repo.findMany(filtersFor(viewer, q), 0, EXPORT_LIMIT);
  const headers = platformHeaders(t, 'audit', ['created_at', 'admin', 'role', 'action', 'outcome', 'organization', 'target_type', 'target_id', 'reason', 'ip_address']);
  return toCsv(
    rows.map((row) => ({
      created_at: row.created_at.toISOString(),
      admin: row.platform_admin?.name ?? '',
      role: row.role ?? '',
      action: row.action,
      outcome: row.outcome,
      organization: row.organization?.slug ?? '',
      target_type: row.target_type ?? '',
      target_id: row.target_id ?? '',
      reason: row.reason ?? '',
      ip_address: row.ip_address ?? '',
    })),
    { headers, guardFormulas: true }
  );
};

/** The platform-audit entries of one clinic (its page in the console). */
export const forOrganization = async (organization_id: string, page = 1, pageSize = DEFAULT_PAGE_SIZE) => {
  const safePage = Math.max(1, page);
  const [rows, total] = await Promise.all([repo.findForOrganization(organization_id, (safePage - 1) * pageSize, pageSize), repo.countForOrganization(organization_id)]);
  return { items: rows.map(present), total, page: safePage, page_size: pageSize };
};
