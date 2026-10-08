import type { BadgeVariant } from '../ui';

/**
 * Client mirror of `server/src/shared/campaign-status.ts` (the server is the source of truth) — 024 (MVP v1.19 §18
 * *Campaign transitions*, §14 rules 15–18): which status a campaign and a recipient may move to — plus what the campaign
 * screens show about them (contracts/ui.md `components/campaigns/campaignStatus.ts`): badge variants and the text keys
 * of the statuses, exclusion reasons and cancel reasons.
 */

export const CAMPAIGN_STATUSES = ['scheduled', 'sending', 'completed', 'cancelled'] as const;
export type CampaignStatusName = (typeof CAMPAIGN_STATUSES)[number];

export const CAMPAIGN_TRANSITIONS: Readonly<Record<CampaignStatusName, readonly CampaignStatusName[]>> = {
  scheduled: ['sending', 'cancelled'],
  sending: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
};

export const canMoveCampaign = (from: CampaignStatusName, to: CampaignStatusName): boolean =>
  CAMPAIGN_TRANSITIONS[from]?.includes(to) ?? false;

/** Rule 18: *Cancel campaign* is offered while the campaign is scheduled or sending. */
export const canCancel = (status: CampaignStatusName): boolean => canMoveCampaign(status, 'cancelled');

export const RECIPIENT_STATUSES = ['pending', 'released', 'excluded'] as const;
export type RecipientStatusName = (typeof RECIPIENT_STATUSES)[number];

export const RECIPIENT_TRANSITIONS: Readonly<Record<RecipientStatusName, readonly RecipientStatusName[]>> = {
  pending: ['released', 'excluded'],
  released: [],
  excluded: [],
};

export const canMoveRecipient = (from: RecipientStatusName, to: RecipientStatusName): boolean =>
  RECIPIENT_TRANSITIONS[from]?.includes(to) ?? false;

// ---------------------------------------------------------------------------------------------------------------
// Client only: badges and texts.
// ---------------------------------------------------------------------------------------------------------------

/** contracts/ui.md: scheduled info, sending primary, completed success, cancelled neutral. */
export const CAMPAIGN_STATUS_VARIANTS: Readonly<Record<CampaignStatusName, BadgeVariant>> = {
  scheduled: 'info',
  sending: 'primary',
  completed: 'success',
  cancelled: 'neutral',
};

export const campaignStatusLabelKey = (status: CampaignStatusName) => `campaigns.statuses.${status}`;
export const recipientStatusLabelKey = (status: RecipientStatusName) => `campaigns.recipient_statuses.${status}`;

/** §14 rules 14–16 (Prisma `CampaignExclusion`): why a matched patient gets no campaign message, most telling first. */
export const CAMPAIGN_EXCLUSIONS = ['no_marketing_consent', 'channel_opted_out', 'no_recipient', 'already_contacted_today', 'patient_inactive'] as const;
export type CampaignExclusion = (typeof CAMPAIGN_EXCLUSIONS)[number];

export const exclusionLabelKey = (reason: CampaignExclusion) => `campaigns.exclusions.${reason}`;

/** §14 rules 15 and 18 (Prisma `CampaignCancelReason`): a user's cancel, or the system's at the start. */
export const CAMPAIGN_CANCEL_REASONS = ['user', 'audience_too_large', 'no_eligible_recipients', 'channel_unavailable'] as const;
export type CampaignCancelReason = (typeof CAMPAIGN_CANCEL_REASONS)[number];

export const cancelReasonLabelKey = (reason: CampaignCancelReason) => `campaigns.cancel_reasons.${reason}`;

/** What the campaign screens count as sent: the messages that left (sent, delivered or read). */
export const sentCount = (c: { messages: Record<'sent' | 'delivered' | 'read', number> }): number => c.messages.sent + c.messages.delivered + c.messages.read;

/** The patients excluded at the start and at release, every reason together. */
export const excludedCount = (c: { excluded_counts: Partial<Record<CampaignExclusion, number>> }): number =>
  Object.values(c.excluded_counts).reduce<number>((sum, n) => sum + (n ?? 0), 0);

/** Recipients still waiting to be released: matched − released − excluded (0 before the start). */
export const pendingCount = (c: { matched_count: number; released_count: number; excluded_counts: Partial<Record<CampaignExclusion, number>> }): number =>
  Math.max(0, c.matched_count - c.released_count - excludedCount(c));
