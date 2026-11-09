import type { TenantDeletion } from '@prisma/client';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { AppError, notFound } from '../../shared/errors';
import { storage } from '../../shared/storage';
import { runAsOrganization } from '../../shared/request-context';
import { bustStatus } from '../../shared/tenant-status';
import { cacheKey, invalidateHosts, invalidatePrefix } from '../../shared/cache';
import { deletionOrder, keptReferencesToClear, optionalLinksToClear } from '../../shared/tenant-tables';
import * as auditService from '../audit/audit.service';
import * as authService from '../auth/auth.service';
import * as identityService from '../identity/identity.service';
import * as exportRepo from '../tenant-export/tenant-export.repository';
import { notifyClinic } from '../lifecycle/lifecycle.notices';
import { registerLifecycleStep } from '../lifecycle/lifecycle.service';
import * as platformRepo from '../platform-lifecycle/platform-lifecycle.repository';
import * as repo from './tenant-deletion.repository';
import * as statusRepo from './tenant-deletion.status.repository';

/**
 * 034 (MVP v1.30 §25 L5–L10): deleting a cancelled clinic — scheduled by a platform owner (step-up, reason) for a day
 * after the retention period, confirmed by an Owner (the address name and a copy of the records), cancellable until it
 * runs (also by reactivation), reminded 30 / 7 / 1 days before, executed by the daily job in a fixed order with
 * checkpoints, leaving a tombstone, the audit history and the platform's records.
 */
const DAY_MS = 24 * 60 * 60 * 1000;
const REMINDER_DAYS = [30, 7, 1] as const;
/** A deletion can be cancelled until its run takes it. */
const CANCELLABLE = ['scheduled', 'confirmed'] as const;

export interface Meta {
  ip_address: string | null;
  user_agent: string | null;
}

const dayOf = (at: Date) => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
const isoDay = (at: Date) => dayOf(at).toISOString().slice(0, 10);

export const present = (row: TenantDeletion | null) =>
  row && {
    id: row.id,
    status: row.status,
    scheduled_for: isoDay(row.scheduled_for),
    retention_ends_at: row.retention_ends_at,
    scheduled_reason: row.scheduled_reason,
    owner_confirmed_at: row.owner_confirmed_at,
    owner_copy: row.owner_copy,
    cancelled_at: row.cancelled_at,
    cancelled_reason: row.cancelled_reason,
    step: row.step,
    result_counts: row.result_counts,
    started_at: row.started_at,
    completed_at: row.completed_at,
    created_at: row.created_at,
  };

const audit = (organization_id: string, who: { user_id?: string | null; admin_id?: string | null }, meta: Meta, entity_id: string, action: 'create' | 'update' | 'delete', description: string) =>
  auditService.record({
    organization_id,
    user_id: who.user_id ?? null,
    impersonator_id: who.admin_id ?? null,
    action,
    entity_type: 'tenant_deletion',
    entity_id,
    description,
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });

/** The earliest day a deletion may run: the cancellation plus the retention period (placeholder D10). */
export const retentionEnd = (cancelledAt: Date | null): Date => new Date((cancelledAt ?? new Date()).getTime() + env.TENANT_RETENTION_DAYS * DAY_MS);

// ---- the platform owner -----------------------------------------------------------------------------------------------

export const schedule = (organization_id: string, input: { scheduled_for: string; reason: string }, adminId: string, meta: Meta) =>
  runAsOrganization(organization_id, async () => {
    const org = await repo.organizationFacts(organization_id);
    if (!org) throw notFound('errors.not_found');
    if (org.status !== 'cancelled') throw new AppError(409, 'errors.deletion_not_cancelled', { code: 'deletion_not_cancelled' });
    if (await repo.findOpen(organization_id)) throw new AppError(409, 'errors.deletion_exists', { code: 'deletion_exists' });
    const ends = retentionEnd(org.status_changed_at);
    const day = new Date(`${input.scheduled_for}T00:00:00.000Z`);
    if (Number.isNaN(day.getTime()) || day < dayOf(ends)) {
      throw new AppError(422, 'errors.deletion_before_retention', { code: 'deletion_before_retention', earliest: isoDay(ends) }, { date: isoDay(ends) });
    }
    const row = await repo.create({ organization_id, scheduled_for: day, retention_ends_at: ends, scheduled_by_admin_id: adminId, scheduled_reason: input.reason });
    void audit(organization_id, { admin_id: adminId }, meta, row.id, 'create', `create tenant_deletion ${row.id} for ${isoDay(day)}`);
    await notifyClinic(organization_id, 'deletion_scheduled', { date: isoDay(day) }, `${row.id}:scheduled`);
    return present(row);
  });

/** Cancels the open deletion (a platform owner with a reason, or `reactivated` when the clinic comes back). */
export const cancel = (organization_id: string, reason: string, adminId: string | null, meta: Meta) =>
  runAsOrganization(organization_id, async () => {
    const open = await repo.findOpen(organization_id);
    if (!open) throw notFound('errors.deletion_not_found');
    // Compare-and-set: a run that took the deletion after it was read is never "cancelled" behind its back.
    const cancelled = await repo.updateIf(open.id, CANCELLABLE, { status: 'cancelled', cancelled_at: new Date(), cancelled_reason: reason, cancelled_by_admin_id: adminId });
    if (!cancelled) throw new AppError(409, 'errors.deletion_not_open', { code: 'deletion_not_open' });
    // An audit entry needs an actor: a reactivation by payment has none, so the operator who scheduled it stands in.
    void audit(organization_id, { admin_id: adminId ?? open.scheduled_by_admin_id }, meta, open.id, 'update', `update tenant_deletion ${open.id} cancelled${adminId ? '' : ' (the clinic was reactivated)'}`);
    await notifyClinic(organization_id, 'deletion_cancelled', {}, `${open.id}:cancelled`);
    return present(await repo.findById(open.id));
  });

/** True while the clinic's content is being removed: it stays cancelled and read-only until the run ends. */
export const isRunning = (organization_id: string): Promise<boolean> => runAsOrganization(organization_id, () => statusRepo.isRunning(organization_id));

/** The reactivation hook (§25 L7): a clinic that comes back keeps its data. Never throws. */
export const cancelOnReactivation = async (organization_id: string, adminId: string | null = null): Promise<void> => {
  try {
    const open = await runAsOrganization(organization_id, () => repo.findOpen(organization_id));
    if (open && open.status !== 'running') await cancel(organization_id, 'reactivated', adminId, { ip_address: null, user_agent: null });
  } catch (err) {
    logger.warn('Deletion cancel on reactivation failed', { organization_id, error: (err as Error).message });
  }
};

export const historyOf = (organization_id: string) => runAsOrganization(organization_id, async () => (await repo.history(organization_id)).map(present));

// ---- the Owner ---------------------------------------------------------------------------------------------------------

export interface OwnerActor {
  id: string;
  organization_id: string;
  branch_id?: string | null;
}

export const forOwner = (actor: OwnerActor) =>
  runAsOrganization(actor.organization_id, async () => {
    const [open, org, downloaded] = await Promise.all([repo.findOpen(actor.organization_id), repo.organizationFacts(actor.organization_id), exportRepo.hasDownloaded(actor.organization_id)]);
    return { deletion: present(open), slug: org?.slug ?? '', export_downloaded: downloaded };
  });

export const confirm = (actor: OwnerActor, input: { slug: string; copy: 'export_downloaded' | 'kept_elsewhere' }, meta: Meta) =>
  runAsOrganization(actor.organization_id, async () => {
    const open = await repo.findOpen(actor.organization_id);
    if (!open || open.status !== 'scheduled') throw notFound('errors.deletion_not_found');
    const org = await repo.organizationFacts(actor.organization_id);
    if (!org || input.slug.trim() !== org.slug) throw new AppError(422, 'errors.validation_error', [{ field: 'slug', key: 'errors.deletion_slug_mismatch' }]);
    if (input.copy === 'export_downloaded' && !(await exportRepo.hasDownloaded(actor.organization_id))) {
      throw new AppError(422, 'errors.validation_error', [{ field: 'copy', key: 'errors.deletion_needs_copy' }]);
    }
    if (!(await repo.updateIf(open.id, ['scheduled'], { status: 'confirmed', owner_confirmed_by_user_id: actor.id, owner_confirmed_at: new Date(), owner_copy: input.copy }))) {
      throw notFound('errors.deletion_not_found');
    }
    void audit(actor.organization_id, { user_id: actor.id }, meta, open.id, 'update', `update tenant_deletion ${open.id} confirmed by the Owner`);
    return forOwner(actor);
  });

export const withdraw = (actor: OwnerActor, meta: Meta) =>
  runAsOrganization(actor.organization_id, async () => {
    const open = await repo.findOpen(actor.organization_id);
    if (!open || open.status !== 'confirmed') throw notFound('errors.deletion_not_found');
    // Too late once the run has taken it (compare-and-set).
    if (!(await repo.updateIf(open.id, ['confirmed'], { status: 'scheduled', owner_confirmed_by_user_id: null, owner_confirmed_at: null, owner_copy: null }))) {
      throw new AppError(409, 'errors.deletion_not_open', { code: 'deletion_not_open' });
    }
    void audit(actor.organization_id, { user_id: actor.id }, meta, open.id, 'update', `update tenant_deletion ${open.id} confirmation withdrawn`);
    return forOwner(actor);
  });

// ---- the daily job --------------------------------------------------------------------------------------------------------

/** The steps of a run in order; a failed run resumes after the last step recorded in `step`. */
const STEP_FILES = 'files';
const STEP_LINKS = 'links';
const STEP_PEOPLE = 'people';
const STEP_TOMBSTONE = 'tombstone';
export const runSteps = (): string[] => [STEP_FILES, STEP_LINKS, ...deletionOrder(), STEP_PEOPLE, STEP_TOMBSTONE];

/** Executes one deletion (resumable). Returns the counts recorded on it. */
export const execute = (deletionId: string, organization_id: string, now: Date) =>
  runAsOrganization(organization_id, async () => {
    const open = await repo.findOpen(organization_id);
    if (!open || open.id !== deletionId || (open.status !== 'confirmed' && open.status !== 'running')) return null;
    const org = await repo.organizationFacts(organization_id);
    if (!org) return null;
    // Only a cancelled clinic is deleted (or a deleted one, resuming its last step). One that came back keeps its data:
    // a deletion not yet started is cancelled; a started one is left for the operators (reactivation refuses it).
    if (org.status !== 'cancelled' && org.status !== 'deleted') {
      if (open.status === 'confirmed') await cancelOnReactivation(organization_id);
      else logger.error('Tenant deletion stopped: the clinic is no longer cancelled', { deletionId, organization_id, status: org.status });
      return null;
    }
    // Take the run (compare-and-set): a cancel or withdraw that landed first wins, and nothing is removed.
    if (!(await repo.updateIf(open.id, ['confirmed', 'running'], { status: 'running', started_at: open.started_at ?? now }))) return null;
    // §25 L20: the run is recorded on behalf of the Owner who confirmed it and the operator who scheduled it.
    const who = { user_id: open.owner_confirmed_by_user_id, admin_id: open.scheduled_by_admin_id };
    const system = { ip_address: null, user_agent: null };
    if (!open.step) void audit(organization_id, who, system, open.id, 'delete', `delete tenant_deletion ${open.id} started`);
    const counts: Record<string, number> = { ...((open.result_counts as Record<string, number>) ?? {}) };
    const steps = runSteps();
    const resumeAt = open.step ? steps.indexOf(open.step) + 1 : 0;
    for (const step of steps.slice(resumeAt)) {
      if (step === STEP_FILES) {
        const keys = [...new Set([...(await exportRepo.storageKeys(organization_id)), ...(await repo.exportArchiveKeys(organization_id))])];
        for (const key of keys) await storage().remove(key);
        counts.files = keys.length;
      } else if (step === STEP_LINKS) {
        let cleared = 0;
        for (const { model, columns } of [...optionalLinksToClear(), ...keptReferencesToClear()]) cleared += await repo.clearLink(model, organization_id, columns);
        counts.links_cleared = cleared;
      } else if (step === STEP_PEOPLE) {
        const ids = await repo.userIds(organization_id);
        for (const { id, identity_id } of ids) {
          await repo.anonymiseUser(id);
          await authService.revokeUser(id);
          // 035 (§6 rule 33): the person is anonymised too once this was their last clinic; otherwise they keep signing in elsewhere.
          await identityService.anonymiseIfOrphan(identity_id);
        }
        await repo.anonymiseBranches(organization_id);
        counts.users_anonymised = ids.length;
      } else if (step === STEP_TOMBSTONE) {
        await repo.tombstone(organization_id, now, org.status === 'deleted' ? 'cancelled' : org.status);
      } else {
        counts[step] = await repo.deleteAll(step, organization_id);
      }
      await repo.update(open.id, { step, result_counts: counts });
    }
    await repo.update(open.id, { status: 'completed', completed_at: now, result_counts: counts });
    const removed = Object.entries(counts).filter(([key]) => /^[A-Z]/.test(key)).reduce((sum, [, n]) => sum + n, 0);
    void audit(organization_id, who, system, open.id, 'delete', `delete tenant_deletion ${open.id} completed: ${removed} records and ${counts.files ?? 0} files removed`);
    await bustStatus(organization_id);
    await invalidateHosts();
    // todo-later 666: the clinic's cached answers (reports 10 min, dashboard 5 min, currency, search, ...) are all under its own prefix - nothing of a deleted clinic lingers in Redis.
    await invalidatePrefix(cacheKey(organization_id, ''));
    return counts;
  });

export const runDue = async (now: Date): Promise<Record<string, number>> => {
  let completed = 0;
  let skipped = 0;
  let failed = 0;
  for (const row of await platformRepo.deletionsDue(dayOf(now))) {
    try {
      if (await execute(row.id, row.organization_id, now)) completed += 1;
      else skipped += 1;
    } catch (err) {
      failed += 1;
      logger.error('Tenant deletion failed; it resumes on the next run', { deletionId: row.id, organization_id: row.organization_id, error: (err as Error).message });
    }
  }
  return { completed, skipped, failed };
};

/**
 * §25 L8: the 30-, 7- and 1-day reminders. Each run sends the nearest one already reached and not yet sent, so a
 * missed run (or a date fewer than 30 days away) still reminds — late, with the real days left — and never twice.
 */
export const remind = async (now: Date): Promise<Record<string, number>> => {
  let sent = 0;
  let errors = 0;
  const today = dayOf(now);
  for (const row of await platformRepo.deletionsBetween(new Date(today.getTime() + DAY_MS), new Date(today.getTime() + Math.max(...REMINDER_DAYS) * DAY_MS))) {
    const left = Math.round((dayOf(row.scheduled_for).getTime() - today.getTime()) / DAY_MS);
    const threshold = Math.min(...REMINDER_DAYS.filter((days) => left <= days));
    try {
      if (await notifyClinic(row.organization_id, 'deletion_reminder', { days: left, date: isoDay(row.scheduled_for) }, `${row.id}:${threshold}`)) sent += 1;
    } catch (err) {
      errors += 1;
      logger.warn('Deletion reminder failed', { deletionId: row.id, error: (err as Error).message });
    }
  }
  return { reminders: sent, errors };
};

registerLifecycleStep('deletion-reminders', remind);
registerLifecycleStep('deletions', runDue);
