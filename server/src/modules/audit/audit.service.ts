import { randomUUID } from 'crypto';
import { logger } from '../../config/logger';
import { logEvent } from '../../shared/log/events';
import { errorFields } from '../../shared/log/error-fields';
import { AppError } from '../../shared/errors';
import { toCsv } from '../../shared/csv';
import { nowInZone } from '../../shared/time';
import { AUDIT_ACTIONS, DEFAULT_PAGE_SIZE, EXCLUDED_FIELDS, type AuditAction } from './audit.constants';
import { ENTITY_TYPES, type AuditedResource } from './audit.registry';
import * as auditRepository from './audit.repository';
import { auditQueue } from './audit.queue';

/** One queued audit entry (mirrors the AuditLog columns; the worker persists it as-is). */
export interface AuditEntry {
  /** AUDT-01: set by `record` before the entry is queued (the row's primary key), so a retry or the direct fallback never writes it twice. */
  id?: string;
  organization_id: string;
  branch_id?: string | null;
  /** The clinic user who acted; null when only a platform administrator did (support actions, 027). */
  user_id: string | null;
  /** 027 (MVP v1.22 §17 rule 8): the platform administrator acting as support, when there is one. */
  impersonator_id?: string | null;
  /** 028 (P50): the support session a request was made in. */
  support_session_id?: string | null;
  system_actor?: boolean;
  action: AuditAction;
  entity_type: string;
  entity_id: string;
  description: string;
  changes?: Record<string, { before: unknown; after: unknown }> | null;
  ip_address?: string | null;
  user_agent?: string | null;
}

export const snapshot = (resource: AuditedResource, id: string) => auditRepository.snapshot(resource, id);

const isDecimalLike = (value: unknown): value is { toString: () => string } =>
  !!value && typeof value === 'object' && 'toFixed' in (value as object) && typeof (value as { toString: () => string }).toString === 'function';

const normalise = (value: unknown): unknown => {
  if (value instanceof Date) return value.toISOString();
  if (isDecimalLike(value)) return value.toString(); // Prisma Decimal
  return value;
};

const DATE_STRING = /^\d{4}-\d{2}-\d{2}/;

/**
 * Value-aware comparison (011 research R11, H4): a Prisma Decimal against a number/numeric string
 * compares numerically (`"350"` equals `"350.00"`), and a Date against a `YYYY-MM-DD` string compares
 * only the date part — both would otherwise report an unchanged value as a spurious change. The
 * stored `before`/`after` values are unaffected (only used for the equality check).
 */
/** The `id` of a reference object (`{ id, name, … }` — e.g. a `PersonRef`), or `undefined`. */
const refId = (value: unknown): string | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date) && typeof (value as { id?: unknown }).id === 'string'
    ? (value as { id: string }).id
    : undefined;

/**
 * 024: a JSON object's keys in one order (recursively; arrays keep theirs), so a JSONB column — whose keys Postgres
 * stores in its own order — compared with the same object the API returns in another order is not a change (e.g. a
 * campaign's `excluded_counts`, listed by the API most telling reason first).
 */
const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object' || value instanceof Date || isDecimalLike(value)) return value;
  return Object.fromEntries(
    Object.keys(value as Record<string, unknown>)
      .sort()
      .map((key) => [key, canonical((value as Record<string, unknown>)[key])])
  );
};

const same = (a: unknown, b: unknown): boolean => {
  // 024: a foreign-key column (`created_by` = a uuid) against the reference the API returns for it (`created_by: { id,
  // name, name_ar }`) is the same person — not a change.
  if (typeof a === 'string' && refId(b) !== undefined) return a === refId(b);
  if (typeof b === 'string' && refId(a) !== undefined) return b === refId(a);
  if (isDecimalLike(a) || isDecimalLike(b)) {
    const an = Number(isDecimalLike(a) ? a.toString() : a);
    const bn = Number(isDecimalLike(b) ? b.toString() : b);
    if (!Number.isNaN(an) && !Number.isNaN(bn)) return an === bn;
  }
  const aDateStr = a instanceof Date ? a.toISOString().slice(0, 10) : typeof a === 'string' && DATE_STRING.test(a) ? a.slice(0, 10) : null;
  const bDateStr = b instanceof Date ? b.toISOString().slice(0, 10) : typeof b === 'string' && DATE_STRING.test(b) ? b.slice(0, 10) : null;
  if ((a instanceof Date && bDateStr) || (b instanceof Date && aDateStr)) {
    return aDateStr === bDateStr;
  }
  return JSON.stringify(canonical(normalise(a))) === JSON.stringify(canonical(normalise(b)));
};

/**
 * Spec §17 "Changes JSON Structure": top-level fields whose value differs between the record before
 * the request and the record the API returned. Password fields never appear (rule 5).
 */
export const diff = (before: Record<string, unknown> | null, after: Record<string, unknown> | null) => {
  if (!before || !after) return null;
  const changes: Record<string, { before: unknown; after: unknown }> = {};
  for (const key of Object.keys(after)) {
    if (EXCLUDED_FIELDS.has(key) || !(key in before)) continue;
    if (!same(before[key], after[key])) changes[key] = { before: normalise(before[key]), after: normalise(after[key]) };
  }
  return Object.keys(changes).length ? changes : null;
};

/** 022: the entry of a removed row — every field of the record before the request, each now `null`. */
export const removal = (before: Record<string, unknown> | null) => {
  if (!before) return null;
  const changes: Record<string, { before: unknown; after: unknown }> = {};
  for (const [key, value] of Object.entries(before)) {
    if (!EXCLUDED_FIELDS.has(key)) changes[key] = { before: normalise(value), after: null };
  }
  return Object.keys(changes).length ? changes : null;
};

/** Removes anything a snapshot may carry that must never be persisted or compared (rule 5). */
export const sanitize = (record: Record<string, unknown> | null) => {
  if (!record) return null;
  const copy: Record<string, unknown> = { ...record };
  for (const field of EXCLUDED_FIELDS) delete copy[field];
  delete copy.provider_assets;
  delete copy.provider_assets_snapshot;
  if (copy.prescriber_snapshot && typeof copy.prescriber_snapshot === 'object') {
    const prescriber = { ...copy.prescriber_snapshot } as Record<string, unknown>;
    delete prescriber.assets;
    copy.prescriber_snapshot = prescriber;
  }
  // Snapshots of users/roles carry join rows; the API payload flattens them — mirror that so diffs line up.
  if (Array.isArray(copy.user_roles)) {
    copy.roles = (copy.user_roles as { role: unknown }[]).map((ur) => ur.role);
    delete copy.user_roles;
  }
  if (Array.isArray(copy.role_permissions)) {
    copy.permissions = (copy.role_permissions as { scope: unknown; permission: { resource: string; action: string } }[]).map((rp) => ({
      resource: rp.permission.resource,
      action: rp.permission.action,
      scope: rp.scope,
    }));
    delete copy.role_permissions;
  }
  return copy;
};

export const describe = (action: AuditAction, entityType: string, entityId: string) => `${action} ${entityType} ${entityId}`;

export const recordWithin = auditRepository.createWithin;

/**
 * Non-blocking persistence: enqueue for the worker; if Redis refuses, write directly so nothing is
 * lost (research R5). Callers never await this.
 */
export const record = async (given: AuditEntry) => {
  const entry: AuditEntry = { ...given, id: given.id ?? randomUUID() };
  try {
    await auditQueue().add('audit', entry);
  } catch (err) {
    logger.warn('Audit queue unavailable — writing entry directly', { error: (err as Error).message });
    try {
      await auditRepository.create(entry);
    } catch (writeErr) {
      // AUDT-01: the entry itself is not echoed (its changes hold clinical values) - the alert needs only what was lost.
      logEvent('audit.entry_lost', { entity_type: entry.entity_type, entity_id: entry.entity_id, action: entry.action, ...errorFields(writeErr) });
    }
  }
};

export interface ListQuery {
  entity_type?: string;
  action?: AuditAction;
  user_id?: string;
  support_session?: string;
  from?: Date;
  to?: Date;
  skip?: number;
  take?: number;
}

const page = async (filters: auditRepository.AuditFilters, skip = 0, take = DEFAULT_PAGE_SIZE) => {
  const [items, total] = await Promise.all([auditRepository.findMany(filters, skip, take), auditRepository.count(filters)]);
  return { items, total, skip, take };
};

export const meta = () => ({ entity_types: ENTITY_TYPES, actions: AUDIT_ACTIONS });

export const list = async (organization_id: string, q: ListQuery) => ({
  ...(await page({ organization_id, entity_type: q.entity_type, action: q.action, user_id: q.user_id, support_session: q.support_session, from: q.from, to: q.to }, q.skip, q.take)),
  meta: meta(),
});

export const listForEntity = (organization_id: string, entity_type: string, entity_id: string, q: ListQuery) =>
  page({ organization_id, entity_type, entity_id }, q.skip, q.take);

export const listForUser = (organization_id: string, user_id: string, q: ListQuery) => page({ organization_id, user_id }, q.skip, q.take);

/**
 * 021 US2 (MVP v1.16 §7 rule 10): the recorded updates of these records — their `changes` and who made them — oldest
 * first. The tooth history reads a tooth record's status changes and a condition's status changes from here.
 */
export const updateHistory = async (organization_id: string, entity_type: string, entity_ids: readonly string[]) =>
  entity_ids.length === 0 ? [] : auditRepository.findUpdatesOf(organization_id, entity_type, entity_ids);

// ---- 062 FR-031: the clinic's own audit-log export ------------------------------------------------------------------------

/** The same limit as the report CSVs: more rows than this and the export is refused, never cut. */
export const EXPORT_LIMIT = 10_000;

type Translate = (key: string, options?: Record<string, unknown>) => string;

/**
 * `GET /audit-logs?format=csv`: the entries the list shows for the same filters, as a CSV file in the reader's language - when, who, what, which record, the description, the source
 * (a support session names the operator) and the NAMES of the fields a change touched. Never the values of a change: those stay on the screen, behind *Details*.
 */
export const exportCsv = async (organization_id: string, q: ListQuery, t: Translate): Promise<{ file: Buffer; rows: number; day: string }> => {
  const filters = { organization_id, entity_type: q.entity_type, action: q.action, user_id: q.user_id, support_session: q.support_session, from: q.from, to: q.to };
  if ((await auditRepository.count(filters)) > EXPORT_LIMIT) throw new AppError(422, 'audit_csv.too_many_rows');
  const entries = await auditRepository.findMany(filters, 0, EXPORT_LIMIT);
  const keys = ['time', 'actor', 'staff_code', 'action', 'entity_type', 'entity_id', 'description', 'source', 'changed_fields'] as const;
  const headers = Object.fromEntries(keys.map((key) => [key, t(`audit_csv.${key}`)]));
  const file = toCsv(
    entries.map((entry) => ({
      time: entry.created_at.toISOString(),
      actor: entry.user ? `${entry.user.first_name} ${entry.user.last_name}`.trim() : '',
      // 064: the code the actor carried in the branch of the operation.
      staff_code: entry.actor_staff_code ?? '',
      action: entry.action,
      entity_type: entry.entity_type,
      entity_id: entry.entity_id,
      description: entry.description,
      source: entry.impersonator ? t('audit_csv.support', { name: entry.impersonator.name }) : '',
      changed_fields: entry.changes && typeof entry.changes === 'object' ? Object.keys(entry.changes as object).join('; ') : '',
    })),
    { headers, guardFormulas: true }
  );
  // The clinic's own day, for the file's name (#975).
  const { timezone } = await auditRepository.findOrganizationTimezone(organization_id);
  return { file, rows: entries.length, day: nowInZone(timezone).date };
};
