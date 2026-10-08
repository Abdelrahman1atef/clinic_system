/**
 * 024 (MVP v1.19 §18 *Campaign transitions*, §14 rules 15–18; data-model.md *Campaign state machine*): which status a
 * campaign and a campaign recipient may move to. Every move is made by a conditional update (`WHERE status = <from>`), so
 * two runners — or a runner and a user cancelling — can never both move the same row; this table says which moves exist
 * at all. Pure, no I/O. Mirrored in `client/src/components/campaigns/campaignStatus.ts`.
 *
 * Campaign: scheduled → sending (start, inside the marketing window) → completed (no recipient pending); scheduled or
 * sending → cancelled (a user, or the system at the start). Completed and cancelled are final.
 * Recipient: pending → released (a message was queued) or excluded (with a reason). Released and excluded are final; a
 * cancelled campaign's pending recipients stay pending.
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

/** Rule 18: a campaign can be cancelled while it is scheduled or sending. */
export const isCancellable = (status: CampaignStatusName): boolean => canMoveCampaign(status, 'cancelled');

/** The statuses a cancel moves from (the conditional update's `WHERE status IN (…)`). */
export const CANCELLABLE_STATUSES: readonly CampaignStatusName[] = CAMPAIGN_STATUSES.filter(isCancellable);

export const RECIPIENT_STATUSES = ['pending', 'released', 'excluded'] as const;
export type RecipientStatusName = (typeof RECIPIENT_STATUSES)[number];

export const RECIPIENT_TRANSITIONS: Readonly<Record<RecipientStatusName, readonly RecipientStatusName[]>> = {
  pending: ['released', 'excluded'],
  released: [],
  excluded: [],
};

export const canMoveRecipient = (from: RecipientStatusName, to: RecipientStatusName): boolean =>
  RECIPIENT_TRANSITIONS[from]?.includes(to) ?? false;
