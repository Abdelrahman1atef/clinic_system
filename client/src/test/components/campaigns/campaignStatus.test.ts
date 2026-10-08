import { describe, it, expect } from 'vitest';
import en from '../../../../public/locales/en/translation.json';
import ar from '../../../../public/locales/ar/translation.json';
import {
  CAMPAIGN_CANCEL_REASONS, CAMPAIGN_EXCLUSIONS, CAMPAIGN_STATUSES, CAMPAIGN_STATUS_VARIANTS, RECIPIENT_STATUSES,
  campaignStatusLabelKey, canCancel, canMoveCampaign, canMoveRecipient, cancelReasonLabelKey, excludedCount, exclusionLabelKey, pendingCount,
  recipientStatusLabelKey, sentCount, type CampaignStatusName, type RecipientStatusName,
} from '../../../components/campaigns/campaignStatus';

const valueAt = (obj: unknown, dotted: string) =>
  dotted.split('.').reduce<unknown>((acc, part) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[part] : undefined), obj);

const CAMPAIGN_ALLOWED = new Set(['scheduled>sending', 'scheduled>cancelled', 'sending>completed', 'sending>cancelled']);
const RECIPIENT_ALLOWED = new Set(['pending>released', 'pending>excluded']);

const CAMPAIGN_PAIRS = CAMPAIGN_STATUSES.flatMap((from) => CAMPAIGN_STATUSES.map((to) => [from, to] as [CampaignStatusName, CampaignStatusName]));
const RECIPIENT_PAIRS = RECIPIENT_STATUSES.flatMap((from) => RECIPIENT_STATUSES.map((to) => [from, to] as [RecipientStatusName, RecipientStatusName]));

/** 024 T004: the client mirror of the campaign state machine (MVP v1.19 §18), over every pair, and what the screens show. */
describe('campaign status (client mirror)', () => {
  it.each(CAMPAIGN_PAIRS)('campaign %s → %s', (from, to) => {
    expect(canMoveCampaign(from, to)).toBe(CAMPAIGN_ALLOWED.has(`${from}>${to}`));
  });

  it.each(RECIPIENT_PAIRS)('recipient %s → %s', (from, to) => {
    expect(canMoveRecipient(from, to)).toBe(RECIPIENT_ALLOWED.has(`${from}>${to}`));
  });

  it('covers 16 campaign pairs and 9 recipient pairs', () => {
    expect(CAMPAIGN_PAIRS).toHaveLength(16);
    expect(RECIPIENT_PAIRS).toHaveLength(9);
  });

  it('offers *Cancel campaign* for scheduled and sending campaigns only', () => {
    expect(CAMPAIGN_STATUSES.filter(canCancel)).toEqual(['scheduled', 'sending']);
  });

  it('badges each status as contracts/ui.md says', () => {
    expect(CAMPAIGN_STATUS_VARIANTS).toEqual({ scheduled: 'info', sending: 'primary', completed: 'success', cancelled: 'neutral' });
  });

  it('words every status, recipient status, exclusion and cancel reason in both languages', () => {
    const keys = [
      ...CAMPAIGN_STATUSES.map(campaignStatusLabelKey),
      ...RECIPIENT_STATUSES.map(recipientStatusLabelKey),
      ...CAMPAIGN_EXCLUSIONS.map(exclusionLabelKey),
      ...CAMPAIGN_CANCEL_REASONS.map(cancelReasonLabelKey),
    ];
    expect(keys).toHaveLength(4 + 3 + 5 + 4);
    const missing = keys.flatMap((key) => [en, ar].filter((catalogue) => typeof valueAt(catalogue, key) !== 'string').map(() => key));
    expect(missing).toEqual([]);
  });

  // 024 T035: the campaign screens' totals.
  it('counts as sent what left (sent, delivered, read), every exclusion together, and what is still pending', () => {
    expect(sentCount({ messages: { sent: 1, delivered: 2, read: 3 } })).toBe(6);
    const c = { matched_count: 10, released_count: 5, excluded_counts: { no_marketing_consent: 2, already_contacted_today: 1 } };
    expect(excludedCount(c)).toBe(3);
    expect(pendingCount(c)).toBe(2);
    expect(pendingCount({ matched_count: 0, released_count: 0, excluded_counts: {} })).toBe(0);
  });
});
