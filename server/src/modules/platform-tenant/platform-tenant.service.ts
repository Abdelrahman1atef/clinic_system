import crypto from 'crypto';
import type { OrganizationStatus, OrganizationType } from '@prisma/client';
import { notFound } from '../../shared/errors';
import { invalidatePrefix, platformKey, platformPrefix, remember } from '../../shared/cache';
import { toCsv } from '../../shared/csv';
import { errorsLastHour } from '../../shared/platform-errors';
import { queueCounts } from '../../shared/queue';
import * as repo from './platform-tenant.repository';
import * as authService from '../auth/auth.service';
import * as usageService from '../usage/usage.service';
import * as platformAuditService from '../platform-audit/platform-audit.service';

/** MVP v1.22 §25 P1 / contracts/platform-api.md: the overview and the clinics list are cached for 60 seconds. */
const CACHE_TTL_SECONDS = 60;
const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;
export const EXPORT_LIMIT = 10_000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Clears every cached platform read (called after a status, profile, plan or provisioning change). */
export const invalidateReads = (): Promise<void> => invalidatePrefix(platformPrefix());

// ---- the overview ------------------------------------------------------------------------------------------------------

const CHANNELS = ['whatsapp', 'sms', 'email'] as const;

export const overview = async (now: Date = new Date()) =>
  remember(platformKey('overview'), CACHE_TTL_SECONDS, async () => {
    const todayStart = usageService.utcDay(now);
    const [byStatus, created7, created30, messages, queues, errors] = await Promise.all([
      repo.countByStatusForPlatform(),
      repo.countCreatedSinceForPlatform(new Date(now.getTime() - 7 * DAY_MS)),
      repo.countCreatedSinceForPlatform(new Date(now.getTime() - 30 * DAY_MS)),
      repo.countMessagesSinceForPlatform(todayStart),
      queueCounts(),
      errorsLastHour(now),
    ]);
    const statuses: OrganizationStatus[] = ['trialing', 'active', 'past_due', 'suspended', 'cancelled'];
    return {
      by_status: Object.fromEntries(statuses.map((status) => [status, byStatus[status] ?? 0])),
      created_7d: created7,
      created_30d: created30,
      messages_today: Object.fromEntries(CHANNELS.map((channel) => [channel, messages[channel] ?? 0])),
      queues,
      errors_last_hour: errors,
    };
  });

// ---- the clinics list ----------------------------------------------------------------------------------------------------

export interface ListQuery {
  q?: string;
  status?: OrganizationStatus;
  type?: OrganizationType;
  country?: string;
  page?: number;
  page_size?: number;
}

type RowRecord = repo.TenantRowRecord;

/** A list row as the API shows it: byte count as a number, timestamps as ISO strings. */
export const presentRow = (row: RowRecord) => ({
  id: row.id,
  name: row.name,
  name_ar: row.name_ar,
  slug: row.slug,
  type: row.type,
  country: row.country,
  status: row.status,
  branches: row.branches,
  active_users: row.active_users,
  patients: row.patients,
  messages_month: row.messages_month,
  storage_bytes: Number(row.storage_bytes),
  created_at: row.created_at,
  last_activity_at: row.last_activity_at,
});

const filtersOf = (q: ListQuery): repo.TenantFilters => ({ q: q.q, status: q.status, type: q.type, country: q.country });

const cacheDigest = (q: ListQuery): string => crypto.createHash('sha256').update(JSON.stringify([q.q ?? '', q.status ?? '', q.type ?? '', q.country ?? '', q.page ?? 1, q.page_size ?? DEFAULT_PAGE_SIZE])).digest('hex').slice(0, 24);

export const list = async (q: ListQuery) => {
  const page = Math.max(1, q.page ?? 1);
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, q.page_size ?? DEFAULT_PAGE_SIZE));
  return remember(platformKey('tenants', cacheDigest(q)), CACHE_TTL_SECONDS, async () => {
    const [rows, total] = await Promise.all([repo.listForPlatform(filtersOf(q), (page - 1) * pageSize, pageSize), repo.countForPlatform(filtersOf(q))]);
    return { items: rows.map(presentRow), total, page, page_size: pageSize };
  });
};

export const exportCsv = async (q: ListQuery): Promise<Buffer> => {
  const rows = await repo.listForPlatform(filtersOf(q), 0, EXPORT_LIMIT);
  const headers = {
    name: 'name', name_ar: 'name_ar', slug: 'slug', type: 'type', country: 'country', status: 'status', branches: 'branches', active_users: 'active_users',
    patients: 'patients', messages_month: 'messages_month', storage_bytes: 'storage_bytes', created_at: 'created_at', last_activity_at: 'last_activity_at',
  };
  return toCsv(
    rows.map((row) => ({ ...presentRow(row), created_at: row.created_at.toISOString(), last_activity_at: row.last_activity_at?.toISOString() ?? '' })),
    { headers, guardFormulas: true }
  );
};

// ---- one clinic ----------------------------------------------------------------------------------------------------------

const requireRow = async (id: string): Promise<RowRecord> => {
  const row = await repo.findRowForPlatform(id);
  if (!row) throw notFound('errors.organization_not_found');
  return row;
};

const requireTenant = async (id: string): Promise<void> => {
  if (!(await repo.exists(id))) throw notFound('errors.organization_not_found');
};

export const detail = async (id: string) => {
  const [row, profile, owners] = await Promise.all([requireRow(id), repo.findProfile(id), repo.findOwners(id)]);
  return {
    tenant: {
      ...presentRow(row),
      email: profile?.email ?? null,
      phone: profile?.phone ?? null,
      currency: profile?.currency ?? null,
      timezone: profile?.timezone ?? null,
      locale: profile?.locale ?? null,
      subscription_plan: profile?.subscription_plan ?? null,
      status_changed_at: profile?.status_changed_at ?? null,
      owners: owners.map((o) => ({ name: `${o.first_name} ${o.last_name}`.trim(), email: o.email })),
    },
  };
};

/** Staff metadata only: name, e-mail, roles, status, last sign-in, locked — no phone, no clinical or personal detail. */
export const staff = async (id: string) => {
  await requireTenant(id);
  const rows = await repo.findStaff(id);
  const items = await Promise.all(
    rows.map(async (u) => ({
      id: u.id,
      name: `${u.first_name} ${u.last_name}`.trim(),
      email: u.email,
      roles: u.user_roles.map((ur) => ur.role.slug),
      status: u.status,
      last_login_at: u.last_login_at,
      locked: (await authService.lockRemainingSeconds(u.id)) > 0,
    }))
  );
  const byRole: Record<string, number> = {};
  for (const item of items) for (const slug of item.roles) byRole[slug] = (byRole[slug] ?? 0) + 1;
  return { by_role: byRole, items };
};

export const branches = async (id: string) => {
  await requireTenant(id);
  return { items: await repo.findBranches(id) };
};

export const usage = async (id: string, from: Date, to: Date) => {
  await requireTenant(id);
  return { items: await usageService.rangeFor(id, from, to) };
};

export const statusHistory = async (id: string) => {
  await requireTenant(id);
  const rows = await repo.findStatusHistory(id);
  return {
    items: rows.map((r) => ({
      from_status: r.from_status,
      to_status: r.to_status,
      reason: r.reason,
      admin: r.platform_admin ? { id: r.platform_admin.id, name: r.platform_admin.name } : null,
      created_at: r.created_at,
    })),
  };
};

export const auditLogs = async (id: string, page = 1) => {
  await requireTenant(id);
  return platformAuditService.forOrganization(id, page);
};
