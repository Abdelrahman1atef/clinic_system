import type { OrganizationStatus } from '@prisma/client';
import { cacheKey, remember } from './cache';
import redis from '../config/redis';
import { runAsOrganization } from './request-context';
import { logger } from '../config/logger';
import * as organizationRepository from '../modules/organization/organization.repository';

/**
 * 027 (MVP v1.22 §25 P11–P13): what an organisation's lifecycle status allows. Pure rules plus the cached lookup used at
 * sign-in, refresh, on every clinic request and in every job.
 */
export type TenantBanner = 'past_due' | 'suspended' | 'cancelled';

export const STATUS_TTL_SECONDS = 60;

/** Statuses whose jobs, automations and queued messages run (P11: messages and jobs ✓). */
export const JOB_STATUSES: readonly OrganizationStatus[] = ['trialing', 'active', 'past_due'];

/** Sign-in and refresh: everyone, except a cancelled organisation where only Owners get in. */
export const canSignIn = (status: OrganizationStatus, isOwner: boolean): boolean => status !== 'cancelled' || isOwner;

/** Changes (every non-read-like write) are refused while suspended or cancelled. */
export const canWrite = (status: OrganizationStatus): boolean => status !== 'suspended' && status !== 'cancelled';

/** Automations, campaigns, overdue runs and the message worker. */
export const canRunJobs = (status: OrganizationStatus): boolean => JOB_STATUSES.includes(status);

/** The banner a signed-in user sees: past due and cancelled are for Owners; suspended is for everyone. */
export const bannerOf = (status: OrganizationStatus, isOwner: boolean): TenantBanner | null => {
  if (status === 'suspended') return 'suspended';
  if (status === 'past_due' && isOwner) return 'past_due';
  if (status === 'cancelled' && isOwner) return 'cancelled';
  return null;
};

const statusKey = (organizationId: string): string => cacheKey(organizationId, 'status');

/** The organisation's status, cached for at most 60 seconds (P12). A missing organisation reads as `cancelled`. */
export const statusOf = (organizationId: string): Promise<OrganizationStatus> =>
  remember(statusKey(organizationId), STATUS_TTL_SECONDS, () => runAsOrganization(organizationId, async () => (await organizationRepository.findStatus(organizationId)) ?? 'cancelled'));

/** Clears the cached status; called on every lifecycle change so open sessions follow within the next request. */
export const bustStatus = async (organizationId: string): Promise<void> => {
  try {
    await redis.del(statusKey(organizationId));
  } catch (err) {
    logger.warn('Tenant status cache clear failed', { organizationId, error: (err as Error).message });
  }
};
