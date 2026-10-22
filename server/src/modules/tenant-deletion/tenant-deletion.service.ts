import type { TenantDeletion } from '@prisma/client';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { AppError, notFound } from '../../shared/errors';
import { storage } from '../../shared/storage';
import { runAsOrganization } from '../../shared/request-context';
import { bustStatus } from '../../shared/tenant-status';
import { invalidateHosts } from '../../shared/cache';
import { deletionOrder, keptReferencesToClear, optionalLinksToClear } from '../../shared/tenant-tables';
import * as auditService from '../audit/audit.service';
import * as authService from '../auth/auth.service';
import * as identityService from '../identity/identity.service';
import * as exportRepo from '../tenant-export/tenant-export.repository';
import { notifyClinic } from '../lifecycle/lifecycle.notices';
import { registerLifecycleStep } from '../lifecycle/lifecycle.service';
import * as platformRepo from '../platform-lifecycle/platform-lifecycle.repository';
import * as repo from './tenant-deletion.repository';

/**
 * 034 (MVP v1.30 §25 L5–L10): deleting a cancelled clinic — scheduled by a platform owner (step-up, reason) for a day
 * after the retention period, confirmed by an Owner (the address name and a copy of the records), cancellable until it
 * runs (also by reactivation), reminded 30 / 7 / 1 days before, executed by the daily job in a fixed order with
 * checkpoints, leaving a tombstone, the audit history and the platform's records.
 */
const DAY_MS = 24 * 60 * 60 * 1000;
const REMINDER_DAYS = [30, 7, 1] as const;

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
    if (open.status === 'running') throw new AppError(409, 'errors.deletion_not_open', { code: 'deletion_not_open' });
    const row = await repo.update(open.id, { status: 'cancelled', cancelled_at: new Date(), cancelled_reason: reason, cancelled_by_admin_id: adminId });
    void audit(organization_id, { admin_id: adminId }, meta, row.id, 'update', `update tenant_deletion ${row.id} cancelled`);
    await notifyClinic(organization_id, 'deletion_cancelled', {}, `${row.id}:cancelled`);
    return present(row);
  });

/** The reactivation hook (§25 L7): a clinic that comes back keeps its data. Never throws. */
export const cancelOnReactivation = async (organization_id: string): Promise<void> => {
  try {
    const open = await runAsOrganization(organization_id, () => repo.findOpen(organization_id));
    if (open && open.status !== 'running') await cancel(organization_id, 'reactivated', null, { ip_address: null, user_agent: null });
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
    const row = await repo.update(open.id, { status: 'confirmed', owner_confirmed_by_user_id: actor.id, owner_confirmed_at: new Date(), owner_copy: input.copy });
    void audit(actor.organization_id, { user_id: actor.id }, meta, row.id, 'update', `update tenant_deletion ${row.id} confirmed by the Owner`);
    return forOwner(actor);
  });

export const withdraw = (actor: OwnerActor, meta: Meta) =>
  runAsOrganization(actor.organization_id, async () => {
    const open = await repo.findOpen(actor.organization_id);
    if (!open || open.status !== 'confirmed') throw notFound('errors.deletion_not_found');
    const row = await repo.update(open.id, { status: 'scheduled', owner_confirmed_by_user_id: null, owner_confirmed_at: null, owner_copy: null });
    void audit(actor.organization_id, { user_id: actor.id }, meta, row.id, 'update', `update tenant_deletion ${row.id} confirmation withdrawn`);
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
    const counts: Record<string, number> = { ...((open.result_counts as Record<string, number>) ?? {}) };
    const steps = runSteps();
    const resumeAt = open.step ? steps.indexOf(open.step) + 1 : 0;
    await repo.update(open.id, { status: 'running', started_at: open.started_at ?? now });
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
    await bustStatus(organization_id);
    await invalidateHosts();
    return counts;
  });

export const runDue = async (now: Date): Promise<Record<string, number>> => {
  let completed = 0;
  let failed = 0;
  for (const row of await platformRepo.deletionsDue(dayOf(now))) {
    try {
      await execute(row.id, row.organization_id, now);
      completed += 1;
    } catch (err) {
      failed += 1;
      logger.error('Tenant deletion failed; it resumes on the next run', { deletionId: row.id, organization_id: row.organization_id, error: (err as Error).message });
    }
  }
  return { completed, failed };
};

export const remind = async (now: Date): Promise<Record<string, number>> => {
  let sent = 0;
  const days = REMINDER_DAYS.map((d) => new Date(dayOf(now).getTime() + d * DAY_MS));
  for (const row of await platformRepo.deletionsOn(days)) {
    const left = Math.round((dayOf(row.scheduled_for).getTime() - dayOf(now).getTime()) / DAY_MS);
    if (await notifyClinic(row.organization_id, 'deletion_reminder', { days: left, date: isoDay(row.scheduled_for) }, `${row.id}:${left}`)) sent += 1;
  }
  return { reminders: sent };
};

registerLifecycleStep('deletion-reminders', remind);
registerLifecycleStep('deletions', runDue);
