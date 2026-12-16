import crypto from 'crypto';
import type { TenantDomain } from '@prisma/client';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { AppError, notFound, validationError } from '../../shared/errors';
import { runAsOrganization } from '../../shared/request-context';
import { invalidateHosts } from '../../shared/cache';
import { hostnameOf, mainHostnames } from '../../shared/tenant-hosts';
import * as auditService from '../audit/audit.service';
import * as entitlementService from '../entitlement/entitlement.service';
import { WITHHELD_MESSAGES } from '../entitlement/entitlement.service';
import { notifyClinic } from '../lifecycle/lifecycle.notices';
import { registerLifecycleStep } from '../lifecycle/lifecycle.service';
import * as directory from '../platform-lifecycle/platform-lifecycle.hosts.repository';
import { hasToken, pointsAtTarget, verificationName } from './tenant-domain.dns';
import * as repo from './tenant-domain.repository';

/**
 * 034 (MVP v1.30 §25 L17–L18, research R10): custom domains. A clinic entitled to `org.custom_domains` (placeholder D9)
 * adds a host, publishes the TXT record with its token and verifies; a verified host is *active* (certificates come on
 * its first visit). The daily check keeps verifying: three failures in a row disable the host and tell the Owners.
 */
export const CUSTOM_DOMAINS_MODULE = 'org.custom_domains';
export const MAX_CHECK_FAILURES = 3;
const HOST_PATTERN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export interface Actor {
  id: string;
  organization_id: string;
}

export interface Meta {
  ip_address: string | null;
  user_agent: string | null;
}

/** Where the clinic's domain should point (a CNAME): the service's base domain, else its main host. */
const pointTo = (): string => env.APP_BASE_DOMAIN || hostnameOf(env.CLIENT_URL) || '';

export const present = (row: TenantDomain) => ({
  id: row.id,
  host: row.host,
  status: row.status,
  verified_at: row.verified_at,
  last_checked_at: row.last_checked_at,
  check_failures: row.check_failures,
  disabled_reason: row.disabled_reason,
  created_at: row.created_at,
  records: [
    { type: 'TXT', name: verificationName(row.host), value: row.verification_token },
    { type: 'CNAME', name: row.host, value: pointTo() },
  ],
});

const audit = (organization_id: string, who: { user_id?: string | null; admin_id?: string | null }, meta: Meta, entity_id: string, action: 'create' | 'update', description: string) =>
  auditService.record({
    organization_id,
    user_id: who.user_id ?? null,
    impersonator_id: who.admin_id ?? null,
    action,
    entity_type: 'tenant_domain',
    entity_id,
    description,
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });

/** The normalised host, or a field failure: a real domain, never one of the service's own addresses. */
export const normaliseHost = (raw: string): string => {
  const host = raw.trim().toLowerCase().replace(/\.+$/, '');
  if (!HOST_PATTERN.test(host)) throw validationError([{ field: 'host', key: 'errors.domain_invalid' }]);
  const base = env.APP_BASE_DOMAIN;
  if ((base && (host === base || host.endsWith(`.${base}`))) || mainHostnames().includes(host)) {
    throw validationError([{ field: 'host', key: 'errors.domain_base_host' }]);
  }
  return host;
};

const token = () => crypto.randomBytes(24).toString('hex');

export const list = (actor: Actor) => runAsOrganization(actor.organization_id, async () => (await repo.list(actor.organization_id)).map(present));

export const add = (actor: Actor, rawHost: string, meta: Meta) =>
  runAsOrganization(actor.organization_id, async () => {
    await refuseWhenNotEntitled(actor.organization_id);
    const host = normaliseHost(rawHost);
    const owner = await directory.domainOwner(host);
    if (owner && owner !== actor.organization_id) throw new AppError(409, 'errors.domain_taken', { code: 'domain_taken' });
    const existing = owner ? await repo.findByHost(actor.organization_id, host) : null;
    if (existing && existing.status !== 'disabled') throw new AppError(409, 'errors.domain_taken', { code: 'domain_taken' });
    // A host the clinic removed (or that was disabled) starts again: a new token, verified anew.
    const row = existing
      ? await repo.update(existing.id, { status: 'pending', verification_token: token(), verified_at: null, check_failures: 0, disabled_reason: null, last_checked_at: null, created_by: actor.id })
      : await repo.create({ organization_id: actor.organization_id, host, verification_token: token(), created_by: actor.id });
    void audit(actor.organization_id, { user_id: actor.id }, meta, row.id, 'create', `create tenant_domain ${row.id} ${host}`);
    return present(row);
  });

/** #115: the refusal names the condition that is missing (plan, specialty, or a switch) rather than always the plan. */
const refuseWhenNotEntitled = async (organization_id: string) => {
  const reason = await entitlementService.withheldReason(organization_id, CUSTOM_DOMAINS_MODULE);
  if (reason) throw new AppError(403, WITHHELD_MESSAGES[reason].message, { code: 'module_not_entitled', cause: reason, module: CUSTOM_DOMAINS_MODULE });
};

export const verify = (actor: Actor, id: string, meta: Meta, now = new Date()) =>
  runAsOrganization(actor.organization_id, async () => {
    // §25 L17: adding and verifying both need the module (a plan that dropped it activates nothing).
    await refuseWhenNotEntitled(actor.organization_id);
    const row = await repo.find(actor.organization_id, id);
    if (!row || row.status === 'disabled') throw notFound('errors.domain_not_found');
    if (!(await hasToken(row.host, row.verification_token))) {
      await repo.update(row.id, { last_checked_at: now });
      throw new AppError(422, 'errors.domain_not_verified', { code: 'domain_not_verified' });
    }
    const updated = await repo.update(row.id, { status: 'active', verified_at: row.verified_at ?? now, last_checked_at: now, check_failures: 0 });
    if (row.status !== 'active') {
      await invalidateHosts();
      void audit(actor.organization_id, { user_id: actor.id }, meta, row.id, 'update', `update tenant_domain ${row.id} verified`);
    }
    return present(updated);
  });

/** The Owner removes a host (kept as disabled `removed`, so the history and the uniqueness stay). */
export const remove = (actor: Actor, id: string, meta: Meta) =>
  runAsOrganization(actor.organization_id, async () => {
    const row = await repo.find(actor.organization_id, id);
    if (!row || row.status === 'disabled') throw notFound('errors.domain_not_found');
    const updated = await repo.update(row.id, { status: 'disabled', disabled_reason: 'removed' });
    await invalidateHosts();
    void audit(actor.organization_id, { user_id: actor.id }, meta, row.id, 'update', `update tenant_domain ${row.id} removed`);
    return present(updated);
  });

/** A platform owner disables a host from the console (step-up checked by the platform route). */
export const disableByOperator = (organization_id: string, id: string, adminId: string, meta: Meta) =>
  runAsOrganization(organization_id, async () => {
    const row = await repo.find(organization_id, id);
    if (!row || row.status === 'disabled') throw notFound('errors.domain_not_found');
    const updated = await repo.update(row.id, { status: 'disabled', disabled_reason: 'operator' });
    await invalidateHosts();
    void audit(organization_id, { admin_id: adminId }, meta, row.id, 'update', `update tenant_domain ${row.id} disabled by the platform`);
    await notifyClinic(organization_id, 'domain_disabled', { host: row.host }, `${row.id}:operator:${Date.now()}`);
    return present(updated);
  });

export const listFor = (organization_id: string) => runAsOrganization(organization_id, async () => (await repo.list(organization_id)).map(present));

/** One domain's daily check (inside its clinic's context). Returns what changed. */
const checkOne = (organization_id: string, id: string, now: Date) =>
  runAsOrganization(organization_id, async (): Promise<'verified' | 'disabled' | 'failed' | 'ok' | 'waiting' | null> => {
    const row = await repo.find(organization_id, id);
    if (!row || row.status === 'disabled') return null;
    const tokenFound = await hasToken(row.host, row.verification_token);
    // C3-20: an ACTIVE domain must also still point at the platform; a pending one is checked for its token only (its owner is mid-setup).
    const found = tokenFound && (row.status !== 'active' || (await pointsAtTarget(row.host, env.TENANT_DOMAIN_TARGET)));
    // An audit entry needs a person: the job's changes are recorded on behalf of the Owner who added the host.
    const system = { ip_address: null, user_agent: null };
    if (row.status === 'pending') {
      if (!found || !(await entitlementService.hasModule(organization_id, CUSTOM_DOMAINS_MODULE))) {
        await repo.update(row.id, { last_checked_at: now });
        return 'waiting';
      }
      await repo.update(row.id, { status: 'active', verified_at: now, last_checked_at: now, check_failures: 0 });
      void audit(organization_id, { user_id: row.created_by }, system, row.id, 'update', `update tenant_domain ${row.id} activated by the daily check`);
      return 'verified';
    }
    if (found) {
      await repo.update(row.id, { last_checked_at: now, check_failures: 0 });
      return 'ok';
    }
    // "Three daily checks in a row": a failure already counted today (a second run the same day) counts nothing more.
    const countedToday = row.check_failures > 0 && !!row.last_checked_at && row.last_checked_at.toISOString().slice(0, 10) === now.toISOString().slice(0, 10);
    const failures = countedToday ? row.check_failures : row.check_failures + 1;
    if (failures < MAX_CHECK_FAILURES) {
      await repo.update(row.id, { last_checked_at: now, check_failures: failures });
      return 'failed';
    }
    await repo.update(row.id, { last_checked_at: now, check_failures: failures, status: 'disabled', disabled_reason: 'verification_lost' });
    void audit(organization_id, { user_id: row.created_by }, system, row.id, 'update', `update tenant_domain ${row.id} disabled after ${failures} failed daily checks`);
    await notifyClinic(organization_id, 'domain_disabled', { host: row.host }, `${row.id}:lost:${now.toISOString().slice(0, 10)}`);
    return 'disabled';
  });

export const recheck = async (now: Date): Promise<Record<string, number>> => {
  const counts: Record<string, number> = { verified: 0, disabled: 0, failed: 0, ok: 0, waiting: 0, errors: 0 };
  for (const row of await directory.domainsToCheck()) {
    try {
      const outcome = await checkOne(row.organization_id, row.id, now);
      if (outcome) counts[outcome] += 1;
    } catch (err) {
      counts.errors += 1;
      logger.warn('Domain check failed', { domainId: row.id, error: (err as Error).message });
    }
  }
  if (counts.verified || counts.disabled) await invalidateHosts();
  return counts;
};

registerLifecycleStep('domains', recheck);
