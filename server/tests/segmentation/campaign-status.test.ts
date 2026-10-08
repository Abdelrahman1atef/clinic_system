import { CampaignRecipientStatus, CampaignStatus } from '@prisma/client';
import {
  CAMPAIGN_STATUSES, CAMPAIGN_TRANSITIONS, CANCELLABLE_STATUSES, RECIPIENT_STATUSES, RECIPIENT_TRANSITIONS,
  canMoveCampaign, canMoveRecipient, isCancellable, type CampaignStatusName, type RecipientStatusName,
} from '../../src/shared/campaign-status';

/** data-model.md *Campaign state machine* (MVP v1.19 §18) — the only moves a campaign may make. */
const CAMPAIGN_ALLOWED = new Set(['scheduled>sending', 'scheduled>cancelled', 'sending>completed', 'sending>cancelled']);
/** §14 rules 15–16 — a recipient leaves `pending` once, for good. */
const RECIPIENT_ALLOWED = new Set(['pending>released', 'pending>excluded']);

const CAMPAIGN_PAIRS: [CampaignStatusName, CampaignStatusName][] = CAMPAIGN_STATUSES.flatMap((from) =>
  CAMPAIGN_STATUSES.map((to) => [from, to] as [CampaignStatusName, CampaignStatusName])
);
const RECIPIENT_PAIRS: [RecipientStatusName, RecipientStatusName][] = RECIPIENT_STATUSES.flatMap((from) =>
  RECIPIENT_STATUSES.map((to) => [from, to] as [RecipientStatusName, RecipientStatusName])
);

/** 024 T004 — constitution IX: a state machine is tested over every pair. */
describe('campaign status transitions', () => {
  it('knows exactly the statuses of the Prisma enums', () => {
    expect([...CAMPAIGN_STATUSES].sort()).toEqual(Object.values(CampaignStatus).sort());
    expect(Object.keys(CAMPAIGN_TRANSITIONS).sort()).toEqual([...CAMPAIGN_STATUSES].sort());
    expect([...RECIPIENT_STATUSES].sort()).toEqual(Object.values(CampaignRecipientStatus).sort());
    expect(Object.keys(RECIPIENT_TRANSITIONS).sort()).toEqual([...RECIPIENT_STATUSES].sort());
  });

  it('covers all 16 campaign pairs and all 9 recipient pairs', () => {
    expect(CAMPAIGN_PAIRS).toHaveLength(16);
    expect(RECIPIENT_PAIRS).toHaveLength(9);
  });

  it.each(CAMPAIGN_PAIRS)('campaign %s → %s', (from, to) => {
    expect(canMoveCampaign(from, to)).toBe(CAMPAIGN_ALLOWED.has(`${from}>${to}`));
  });

  it.each(RECIPIENT_PAIRS)('recipient %s → %s', (from, to) => {
    expect(canMoveRecipient(from, to)).toBe(RECIPIENT_ALLOWED.has(`${from}>${to}`));
  });

  it('never stays in place, never goes back, and never leaves completed or cancelled', () => {
    for (const status of CAMPAIGN_STATUSES) expect(canMoveCampaign(status, status)).toBe(false);
    expect(canMoveCampaign('sending', 'scheduled')).toBe(false);
    for (const final of ['completed', 'cancelled'] as const) expect(CAMPAIGN_TRANSITIONS[final]).toEqual([]);
    for (const final of ['released', 'excluded'] as const) expect(RECIPIENT_TRANSITIONS[final]).toEqual([]);
  });

  it('lets a scheduled or sending campaign be cancelled, nothing else (rule 18)', () => {
    expect(CAMPAIGN_STATUSES.filter(isCancellable)).toEqual(['scheduled', 'sending']);
    expect(CANCELLABLE_STATUSES).toEqual(['scheduled', 'sending']);
  });

  it('refuses an unknown status instead of throwing', () => {
    expect(canMoveCampaign('archived' as CampaignStatusName, 'sending')).toBe(false);
    expect(canMoveRecipient('sent' as RecipientStatusName, 'released')).toBe(false);
  });
});
