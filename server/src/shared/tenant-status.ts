import type { OrganizationStatus, StatusCause } from '@prisma/client';
import { cacheKey, remember } from './cache';
import redis from '../config/redis';
import { capabilities, type DeploymentCapabilities } from '../config/env';
import { runAsOrganization } from './request-context';
import { logger } from '../config/logger';
import * as organizationRepository from '../modules/organization/organization.repository';
import * as tenantDeletionRepository from '../modules/tenant-deletion/tenant-deletion.status.repository';

/**
 * 027 (MVP v1.22 §25 P11–P13): what an organisation's lifecycle status allows. Pure rules plus the cached lookup used at
 * sign-in, refresh, on every clinic request and in every job.
 */
export type TenantBanner = 'past_due' | 'suspended' | 'cancelled' | 'trial' | 'trial_ended';

export const STATUS_TTL_SECONDS = 60;

/** Statuses whose jobs, automations and queued messages run (P11: messages and jobs ✓). */
export const JOB_STATUSES: readonly OrganizationStatus[] = ['trialing', 'active', 'past_due'];

/**
 * Sign-in and refresh: everyone, except a cancelled organisation where only Owners get in. 034 (§25 L10): nobody signs in
 * to a deleted organisation.
 */
export const canSignIn = (status: OrganizationStatus, isOwner: boolean): boolean =>
  status !== 'deleted' && (status !== 'cancelled' || isOwner);

/** Changes (every non-read-like write) are refused while suspended or cancelled. */
export const canWrite = (status: OrganizationStatus): boolean => status !== 'suspended' && status !== 'cancelled' && status !== 'deleted';

/** Automations, campaigns, overdue runs and the message worker. */
export const canRunJobs = (status: OrganizationStatus): boolean => JOB_STATUSES.includes(status);

const DAY_MS = 24 * 60 * 60 * 1000;
const dayOf = (at: Date): number => Math.floor(at.getTime() / DAY_MS);

/** 028 (P41): whole UTC days left in a trial, counting the end day (0 on the last day); null without an end date. */
export const trialDaysLeft = (endsAt: Date | null | undefined, now: Date = new Date()): number | null =>
  endsAt ? Math.max(0, dayOf(endsAt) - dayOf(now)) : null;

/** What the banner needs beyond the status: why a past-due clinic is past due, and when the trial ends. */
export interface TrialFacts {
  cause?: StatusCause | null;
  endsAt?: Date | null;
  now?: Date;
}

/**
 * The banner a signed-in user sees: past due and cancelled are for Owners; suspended is for everyone. 028: an Owner of a
 * trialing clinic sees *Trial — N days left*, and during the grace after a trial *Trial ended — contact us*.
 *
 * 079: except where the installation has no trial. A clinic's own machine was bought, not trialled, and the two trial
 * banners are the only ones that ask the Owner to do something the installation cannot do (choose a plan, pay) - so on
 * the local profile neither is shown, and `past_due` and the rest still are, because a suspended or cancelled clinic is
 * a fact whatever it was installed on.
 */
export const bannerOf = (
  status: OrganizationStatus,
  isOwner: boolean,
  trial?: TrialFacts,
  caps: Pick<DeploymentCapabilities, 'trial'> = capabilities,
): TenantBanner | null => {
  if (status === 'suspended') return 'suspended';
  if (status === 'past_due' && isOwner) return trial?.cause === 'trial_ended' && caps.trial ? 'trial_ended' : 'past_due';
  if (status === 'cancelled' && isOwner) return 'cancelled';
  if (status === 'trialing' && isOwner && trial?.endsAt && caps.trial) return 'trial';
  return null;
};

const statusKey = (organizationId: string): string => cacheKey(organizationId, 'status');

/**
 * The organisation's status, cached for at most 60 seconds (P12). A missing organisation reads as `deleted` (034 —
 * nothing reaches it; before 034 it read as `cancelled`).
 */
export const statusOf = (organizationId: string): Promise<OrganizationStatus> =>
  remember(statusKey(organizationId), STATUS_TTL_SECONDS, () => runAsOrganization(organizationId, async () => (await organizationRepository.findStatus(organizationId)) ?? 'deleted'));

/**
 * True for a clinic that EXISTS and is deleted (its tombstone) - not for an id that was never a clinic, which `statusOf` reads as deleted too. The console answers
 * differently for the two: a change to a tombstoned clinic is refused, an unknown id keeps the route's own answer (a role check first, then not found).
 * A direct read, not the 60-second status cache: a console change is rare, and a guard that fills the cache on a no-op repeat (a second *cancel*) would keep a stale
 * status for a minute.
 */
export const isTombstoned = async (organizationId: string): Promise<boolean> =>
  (await runAsOrganization(organizationId, () => organizationRepository.findStatus(organizationId))) === 'deleted';

/** 034 (§25 L7, L9): true while the (cancelled) organisation's content is being removed. Not cached — asked on writes only. */
export const beingDeleted = (organizationId: string): Promise<boolean> =>
  runAsOrganization(organizationId, () => tenantDeletionRepository.isRunning(organizationId));

/** Clears the cached status; called on every lifecycle change so open sessions follow within the next request. */
export const bustStatus = async (organizationId: string): Promise<void> => {
  try {
    await redis.del(statusKey(organizationId));
  } catch (err) {
    logger.warn('Tenant status cache clear failed', { organizationId, error: (err as Error).message });
  }
};
