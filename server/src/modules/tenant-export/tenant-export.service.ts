import crypto from 'crypto';
import type { TenantExport } from '@prisma/client';
import { consumeChallenge, storeChallenge } from '../../shared/challenge';
import { logger } from '../../config/logger';
import { AppError, notFound } from '../../shared/errors';
import { storage } from '../../shared/storage';
import { runAsOrganization } from '../../shared/request-context';
import * as auditService from '../audit/audit.service';
import { sessionIsLive } from '../auth/auth.service';
import { enqueueExport } from '../lifecycle/lifecycle.queue';
import { notifyClinic } from '../lifecycle/lifecycle.notices';
import { registerExportRunner, registerLifecycleStep } from '../lifecycle/lifecycle.service';
import * as platformRepo from '../platform-lifecycle/platform-lifecycle.repository';
import { buildArchive } from './tenant-export.builder';
import * as repo from './tenant-export.repository';

/**
 * 034 (MVP v1.30 §25 L1–L4): the whole-clinic export — requested by an Owner (or a platform owner for the clinic's
 * Owners), built in the background, downloaded only by a signed-in Owner through a single-use 5-minute link, expired
 * after 24 hours and removed after 7 days. Every request and download is in the clinic's audit log.
 */
const DAY_MS = 24 * 60 * 60 * 1000;
export const LINK_TTL_SECONDS = 300;
export const EXPIRES_AFTER_MS = DAY_MS;
export const KEEP_ARCHIVE_MS = 7 * DAY_MS;
export const PER_DAY = 3;
/** An export still queued or preparing after this long lost its job (a restart, a lost queue hand-off): it fails. */
export const STALE_AFTER_MS = 6 * 60 * 60 * 1000;

export interface ExportActor {
  organization_id: string;
  branch_id?: string | null;
  /** The Owner who asked, or null when a platform owner did. */
  user_id: string | null;
  admin_id?: string | null;
  /** C1-17: the clinic session that asked (the access token's `ses`) - the download link is bound to it. */
  session_id?: string | null;
}

export interface Meta {
  ip_address: string | null;
  user_agent: string | null;
}

const present = (row: TenantExport) => ({
  id: row.id,
  status: row.status,
  progress: row.progress,
  size_bytes: row.size_bytes === null ? null : Number(row.size_bytes),
  counts: row.counts,
  requested_by: row.requested_by_admin_id ? 'platform' : 'owner',
  created_at: row.created_at,
  ready_at: row.ready_at,
  expires_at: row.expires_at,
  removed_at: row.removed_at,
  download_count: row.download_count,
  last_downloaded_at: row.last_downloaded_at,
  error: row.error,
});

const audit = (actor: ExportActor, meta: Meta, entity_id: string, action: 'export' | 'read', description: string) =>
  auditService.record({
    organization_id: actor.organization_id,
    branch_id: actor.branch_id ?? null,
    user_id: actor.user_id,
    impersonator_id: actor.admin_id ?? null,
    action,
    entity_type: 'tenant_export',
    entity_id,
    description,
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });

export const list = (organization_id: string) => runAsOrganization(organization_id, async () => (await repo.list(organization_id)).map(present));

/** Queues a new export (one active per clinic; an Owner may ask three times in 24 hours). */
export const requestExport = (actor: ExportActor, meta: Meta) =>
  runAsOrganization(actor.organization_id, async () => {
    if (await repo.findActive(actor.organization_id)) throw new AppError(409, 'errors.tenant_export_in_progress', { code: 'tenant_export_in_progress' });
    if (actor.user_id && (await repo.countRequestedSince(actor.organization_id, new Date(Date.now() - DAY_MS))) >= PER_DAY) {
      throw new AppError(429, 'errors.tenant_export_limit', { code: 'tenant_export_limit' });
    }
    let row: TenantExport;
    try {
      row = await repo.create({ organization_id: actor.organization_id, requested_by_user_id: actor.user_id, requested_by_admin_id: actor.admin_id ?? null });
    } catch (err) {
      // The partial unique index closes the race between two requests.
      if ((err as { code?: string }).code === 'P2002') throw new AppError(409, 'errors.tenant_export_in_progress', { code: 'tenant_export_in_progress' });
      throw err;
    }
    try {
      await enqueueExport(row.id);
    } catch (err) {
      // Never leave it queued without a job: the one-active rule would refuse every later request.
      await repo.update(row.id, { status: 'failed', error: 'The export could not be queued.' });
      throw err;
    }
    void audit(actor, meta, row.id, 'export', `export tenant_export ${row.id} requested`);
    return present(row);
  });

/** Builds an export (the queue's job). Never throws: a failure is recorded on the export and the Owners are told. */
export const runExport = async (exportId: string): Promise<void> => {
  const organizationId = await platformRepo.exportOwner(exportId);
  if (!organizationId) return;
  await runAsOrganization(organizationId, async () => {
    const row = await repo.find(organizationId, exportId);
    if (!row || (row.status !== 'queued' && row.status !== 'preparing')) return;
    await repo.update(exportId, { status: 'preparing', progress: 0, error: null });
    let ready = false;
    try {
      const result = await buildArchive(exportId, organizationId, async (progress) => {
        await repo.update(exportId, { progress });
      });
      const now = new Date();
      await repo.update(exportId, {
        status: 'ready', progress: 100, storage_key: result.storage_key, size_bytes: BigInt(result.size_bytes),
        counts: result.counts, ready_at: now, expires_at: new Date(now.getTime() + EXPIRES_AFTER_MS),
      });
      ready = true;
    } catch (err) {
      logger.error('Tenant export failed', { exportId, organizationId, error: (err as Error).message });
      await repo.update(exportId, { status: 'failed', error: (err as Error).message.slice(0, 280) });
    }
    // The notice is not part of the export: a bell or mail failure never turns a stored archive into a failed export.
    try {
      await notifyClinic(organizationId, ready ? 'export_ready' : 'export_failed');
    } catch (err) {
      logger.warn('Tenant export notice failed', { exportId, organizationId, error: (err as Error).message });
    }
  });
};

/**
 * #370: the link lives in the challenge store, not in a raw Redis call. On a hosted deployment that is the same Redis; on a clinic's own machine it is the
 * database, because that machine has no Redis - and `redis.set` here meant that exporting the clinic's data on its own machine failed at the first step,
 * with a `RedisNotInProfileError` inside the route that mints the link.
 */
const LINK_NAMESPACE = 'tenant-export';

/** A single-use download URL valid 5 minutes, for a signed-in Owner (§25 L3). */
export const downloadLink = (actor: ExportActor, exportId: string) =>
  runAsOrganization(actor.organization_id, async () => {
    const row = await repo.find(actor.organization_id, exportId);
    if (!row) throw notFound('errors.tenant_export_not_found');
    if (row.status === 'expired' || (row.expires_at && row.expires_at < new Date())) throw new AppError(410, 'errors.tenant_export_expired', { code: 'tenant_export_expired' });
    if (row.status !== 'ready' || !row.storage_key) throw new AppError(409, 'errors.tenant_export_not_ready', { code: 'tenant_export_not_ready' });
    const token = crypto.randomBytes(32).toString('base64url');
    await storeChallenge(
      LINK_NAMESPACE,
      token,
      { exportId, organizationId: actor.organization_id, userId: actor.user_id, branchId: actor.branch_id ?? null, ses: actor.session_id ?? null, minted_ms: Date.now() },
      LINK_TTL_SECONDS,
    );
    return { url: `/api/v1/tenant-exports/download?token=${token}`, expires_in: LINK_TTL_SECONDS };
  });

/** Opens the archive for a download token (consumed on use). */
export const download = async (token: string, meta: Meta) => {
  const claim = await consumeChallenge<{ exportId: string; organizationId: string; userId: string | null; branchId: string | null; ses?: string | null; minted_ms?: number }>(
    LINK_NAMESPACE,
    token,
  );
  if (!claim) throw notFound('errors.tenant_export_not_found');
  // C1-17: the link dies with the session that minted it (signed out, idle, revoked): the token alone is not enough. A link minted for a clinic user
  // always carries its session; one minted without a user (the console) has none to check.
  if (claim.userId && !(await sessionIsLive(claim.userId, claim.ses ?? undefined, claim.minted_ms ?? 0))) throw notFound('errors.tenant_export_not_found');
  return runAsOrganization(claim.organizationId, async () => {
    const row = await repo.find(claim.organizationId, claim.exportId);
    const clinic = await repo.organizationBrief(claim.organizationId);
    if (!row || !row.storage_key || row.status !== 'ready' || !clinic || clinic.status === 'deleted') throw notFound('errors.tenant_export_not_found');
    const opened = await storage().open(row.storage_key, { organizationId: claim.organizationId });
    if (!opened) throw notFound('errors.tenant_export_not_found');
    const now = new Date();
    await repo.markDownloaded(row.id, now);
    void audit({ organization_id: claim.organizationId, branch_id: claim.branchId, user_id: claim.userId }, meta, row.id, 'read', `read tenant_export ${row.id} downloaded`);
    return { stream: opened.stream, size: opened.size, fileName: `clinic-${clinic.slug}-${now.toISOString().slice(0, 10)}.tar.gz` };
  });
};

/**
 * Daily step: links over 24 hours become *expired*; archives older than 7 days are removed; an export whose job was
 * lost fails (else the one-active rule refuses every later request). One row's failure never stops the others.
 */
export const cleanup = async (now: Date): Promise<Record<string, number>> => {
  const counts = { expired: 0, removed: 0, stale: 0, errors: 0 };
  const each = async (what: keyof typeof counts, rows: Array<{ id: string }>, fn: (row: never) => Promise<unknown>) => {
    for (const row of rows) {
      try {
        await fn(row as never);
        counts[what] += 1;
      } catch (err) {
        counts.errors += 1;
        logger.warn('Tenant export cleanup failed for one export', { exportId: row.id, step: what, error: (err as Error).message });
      }
    }
  };
  await each('expired', await platformRepo.exportsToExpire(now), (row: { id: string; organization_id: string }) =>
    runAsOrganization(row.organization_id, () => repo.update(row.id, { status: 'expired' })));
  await each('removed', await platformRepo.archivesToRemove(new Date(now.getTime() - KEEP_ARCHIVE_MS)), async (row: { id: string; organization_id: string; storage_key: string }) => {
    await storage().remove(row.storage_key);
    await runAsOrganization(row.organization_id, () => repo.update(row.id, { removed_at: now }));
  });
  await each('stale', await platformRepo.staleExports(new Date(now.getTime() - STALE_AFTER_MS)), (row: { id: string; organization_id: string }) =>
    runAsOrganization(row.organization_id, () => repo.update(row.id, { status: 'failed', error: 'The export did not finish.' })));
  return counts;
};

/** Whether the clinic downloaded any export (the deletion confirmation's copy). */
export const hasDownloaded = (organization_id: string) => runAsOrganization(organization_id, () => repo.hasDownloaded(organization_id));

registerExportRunner(runExport);
registerLifecycleStep('exports', cleanup);
