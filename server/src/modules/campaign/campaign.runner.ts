import type { CampaignCancelReason, CampaignExclusion } from '@prisma/client';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { isChannelAvailable } from '../channel/channel.driver';
import { tryLock, unlock } from '../../shared/lock';
import { validateFilter } from '../../shared/segment-filters';
import { toMinutes, zonedDateTime } from '../../shared/time';
import * as messageService from '../message/message.service';
import * as limitService from '../limit/limit.service';
import { enqueueQuietly } from '../message/message.queue';
import * as notificationService from '../notification/notification.service';
import * as segmentService from '../segment/segment.service';
import * as entitlementService from '../entitlement/entitlement.service';
import { asOrganization } from '../../shared/jobs';
import * as campaignRepository from './campaign.repository';
import { CAMPAIGN_LIMITS, EXCLUSION_ORDER, RUNNER_LOCK_TTL_MS, runnerLockKey } from './campaign.constants';
import { clinicDigits } from '../../shared/currency-context';

/**
 * 024 research R9 (MVP v1.19 §14 rules 14–16, 18; §21 #4–#7, #10): the campaign runner. `runCampaignTick(now)` is run every
 * minute by the `campaign:tick` job (`campaign.queue.ts`) and by `scripts/campaign-tick.ts --at <ISO>`. It reads the truth
 * again every time — campaigns, consent, the window — so a cancel, a consent change or a new window needs no job
 * bookkeeping. Per organisation with work, under a Redis lock `campaign:org:<id>` (a second runner skips the organisation
 * that minute; correctness never depends on the lock — the conditional status moves and the unique keys decide):
 *
 * 1. **Start** — inside the organisation's marketing window, each campaign whose start has come: the channel still set
 *    up, the copied conditions evaluated now, every matched patient recorded as `pending` (eligible) or `excluded` with the
 *    reason, the counts stored, `sending`. More than `CAMPAIGN_LIMITS.MAX_RECIPIENTS` eligible, none, or the channel gone →
 *    cancelled by the system and its creator told (rule 15).
 * 2. **Release** — inside the window, at most `rate` pending recipients of the organisation, oldest campaign first, each
 *    through `messageService.queueCampaignMessage` (checked again, rendered, the daily key) → `released` with its message
 *    or `excluded` with the reason; the messages enqueued in one batch (rule 16).
 * 3. **Complete** — a sending campaign with no pending recipient → `completed`, its creator told once with the totals.
 *
 * Runner actions are not audit entries (research R18): the campaign, its recipients and the messages are the trail.
 */

export interface CampaignTickResult {
  /** Organisations the runner worked on (another runner held the others' locks — `locked`). */
  organizations: number;
  locked: number;
  started: number;
  /** Cancelled by the system at their start. */
  cancelled: number;
  released: number;
  /** Recipients excluded at release. */
  excluded: number;
  completed: number;
}

type Organization = campaignRepository.RunnerOrganization;
type Exclusions = Partial<Record<CampaignExclusion, number>>;

/** Rule 16: the local time is inside `marketing_window_start` (inclusive) … `marketing_window_end` (exclusive). */
export const insideMarketingWindow = (org: Pick<Organization, 'timezone' | 'marketing_window_start' | 'marketing_window_end'>, now: Date): boolean => {
  const { minutes } = zonedDateTime(now, org.timezone);
  return minutes >= toMinutes(org.marketing_window_start) && minutes < toMinutes(org.marketing_window_end);
};

const cancelAtStart = async (
  campaign: campaignRepository.DueCampaign, organization_id: string, now: Date, reason: CampaignCancelReason, counts: campaignRepository.StartCounts | null
): Promise<boolean> => {
  if (!(await campaignRepository.cancelAtStart(campaign.id, now, reason, counts))) return false;
  await notificationService.notifyCampaign(campaign.created_by, organization_id, campaign, { kind: 'cancelled', reason });
  return true;
};

/** Rule 15: one due campaign. Returns what happened to it (`null` when another runner or a user moved it first). */
const startCampaign = async (campaign: campaignRepository.DueCampaign, org: Organization, now: Date): Promise<'started' | 'cancelled' | null> => {
  if (!(await isChannelAvailable(org.id, campaign.channel))) {
    return (await cancelAtStart(campaign, org.id, now, 'channel_unavailable', null)) ? 'cancelled' : null;
  }
  const checked = validateFilter(campaign.filters, { moneyDigits: clinicDigits() });
  if (!checked.ok) {
    // Copied from a segment that was valid when the campaign was created; the catalogue never shrinks. Left scheduled.
    logger.error('Campaign conditions no longer valid — not started', { campaign_id: campaign.id, errors: checked.errors });
    return null;
  }
  const ctx = await segmentService.contextOf(org.id, now);
  const candidates = await segmentService.candidatesIn(ctx, checked.filter, { marketingOnly: false });
  const recipients: campaignRepository.RecipientSeed[] = candidates.map((candidate) => {
    const verdict = segmentService.eligibility(candidate, campaign.channel);
    return verdict.eligible
      ? { patient_id: candidate.id, status: 'pending', exclusion: null }
      : { patient_id: candidate.id, status: 'excluded', exclusion: verdict.exclusion };
  });
  const excluded: Exclusions = {};
  for (const r of recipients) if (r.exclusion) excluded[r.exclusion] = (excluded[r.exclusion] ?? 0) + 1;
  const eligible = recipients.filter((r) => r.status === 'pending').length;
  const counts: campaignRepository.StartCounts = { matched_count: candidates.length, eligible_count: eligible, excluded_counts: inOrder(excluded) };

  if (eligible > CAMPAIGN_LIMITS.MAX_RECIPIENTS) return (await cancelAtStart(campaign, org.id, now, 'audience_too_large', counts)) ? 'cancelled' : null;
  if (eligible === 0) return (await cancelAtStart(campaign, org.id, now, 'no_eligible_recipients', counts)) ? 'cancelled' : null;
  return (await campaignRepository.start(campaign.id, now, counts, recipients)) ? 'started' : null;
};

const inOrder = (counts: Exclusions): Exclusions =>
  Object.fromEntries(EXCLUSION_ORDER.filter((reason) => (counts[reason] ?? 0) > 0).map((reason) => [reason, counts[reason] as number]));

/** Rule 16: at most `rate` pending recipients of the organisation become messages (or are excluded); one enqueue batch. */
const release = async (org: Organization, now: Date, rate: number, result: CampaignTickResult) => {
  // 028 (P37): at the plan's monthly message allowance a campaign is held, not cancelled, and resumes when quota returns.
  const quota = await limitService.messageDecision(org.id, { source: 'campaign', channelSource: 'own' }, now);
  if (quota.decision === 'refuse') {
    await campaignRepository.holdSending(org.id, now);
    return;
  }
  await campaignRepository.clearHolds(org.id);
  const pending = await campaignRepository.findPending(org.id, rate);
  const queued: string[] = [];
  const touched = new Set<string>();
  for (const recipient of pending) {
    const outcome = await messageService.queueCampaignMessage(
      {
        organization_id: org.id,
        campaign_id: recipient.campaign.id,
        patient_id: recipient.patient_id,
        channel: recipient.campaign.channel,
        content: recipient.campaign.content as unknown as messageService.CampaignContent,
        sent_by: recipient.campaign.created_by,
      },
      now
    );
    if (outcome.status === 'held') {
      await campaignRepository.holdSending(org.id, now);
      break;
    }
    if (outcome.status === 'queued') {
      if (await campaignRepository.release(recipient.id, outcome.message_id, now)) result.released += 1;
      queued.push(outcome.message_id);
    } else if (await campaignRepository.exclude(recipient.id, outcome.exclusion)) {
      result.excluded += 1;
      touched.add(recipient.campaign.id);
    }
  }
  for (const campaign_id of touched) await campaignRepository.storeExcludedCounts(campaign_id, inOrder(await campaignRepository.countExclusions(campaign_id)));
  await enqueueQuietly(queued, org.id);
  if (queued.length > 0) await limitService.noteMessage(org.id, now);
};

/** Rule 16: sending campaigns with nothing pending are complete; their creator is told once with the totals. */
const complete = async (org: Organization, now: Date, result: CampaignTickResult) => {
  for (const campaign of await campaignRepository.findFinished(org.id)) {
    if (!(await campaignRepository.complete(campaign.id, now))) continue;
    result.completed += 1;
    const totals = await campaignRepository.recipientTotals(campaign.id);
    await notificationService.notifyCampaign(campaign.created_by, org.id, campaign, { kind: 'completed', released: totals.released, excluded: totals.excluded });
  }
};

const runOrganization = async (org: Organization, now: Date, rate: number, result: CampaignTickResult) => {
  // E1 (audit C6-13, MVP §25 P33): a clinic whose plan no longer includes segmentation (a tool module) starts and releases nothing - its campaigns
  // wait, untouched, until the module is back; what was already released still completes.
  const entitled = await entitlementService.hasModule(org.id, 'core.segmentation');
  if (entitled && insideMarketingWindow(org, now)) {
    for (const campaign of await campaignRepository.findDue(org.id, now)) {
      const outcome = await startCampaign(campaign, org, now);
      if (outcome === 'started') result.started += 1;
      else if (outcome === 'cancelled') result.cancelled += 1;
    }
    await release(org, now, rate, result);
  }
  await complete(org, now, result);
};

/**
 * One tick at `now` (research R9). `rate` — campaign messages released per organisation this tick — defaults to
 * `CAMPAIGN_RATE_PER_MINUTE` (App. B); tests pass a small one (0 starts campaigns without releasing anything).
 */
export const runCampaignTick = async (now: Date = new Date(), options: { rate?: number } = {}): Promise<CampaignTickResult> => {
  const rate = Math.max(0, Math.floor(options.rate ?? env.CAMPAIGN_RATE_PER_MINUTE));
  const result: CampaignTickResult = { organizations: 0, locked: 0, started: 0, cancelled: 0, released: 0, excluded: 0, completed: 0 };
  for (const org of await campaignRepository.findOrganizationsWithWork(now)) {
    const key = runnerLockKey(org.id);
    const token = await tryLock(key, RUNNER_LOCK_TTL_MS);
    if (!token) {
      result.locked += 1;
      continue;
    }
    result.organizations += 1;
    try {
      await asOrganization(org.id, () => runOrganization(org, now, rate, result));
    } catch (err) {
      logger.error('Campaign tick failed for an organisation', { organization_id: org.id, error: (err as Error).message });
    } finally {
      await unlock(key, token).catch(() => false);
    }
  }
  return result;
};
