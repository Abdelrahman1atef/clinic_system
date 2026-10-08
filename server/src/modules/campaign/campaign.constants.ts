import type { CampaignExclusion, MessageStatus } from '@prisma/client';

/**
 * 024 (MVP v1.19 §14 *Segmentation Amendment* rules 12–18, research R7–R9): the campaign module's limits. One exported
 * object whose properties are read at call time (never copied into a local constant at import), so a test can lower one
 * with `jest.replaceProperty(CAMPAIGN_LIMITS, 'MAX_RECIPIENTS', 2)`.
 */
export const CAMPAIGN_LIMITS = {
  /** D14 / rules 12 and 15: eligible patients one campaign may reach (excluded ones do not count). */
  MAX_RECIPIENTS: 10_000,
  /** D13 / rule 12: how far ahead a campaign may be scheduled. */
  MAX_START_DAYS: 30,
  /** Rule 12: a part's custom message. */
  CUSTOM_MESSAGE_MAX: 1_000,
};

/** The languages a campaign may be written in, in the order they are shown and checked. */
export const CAMPAIGN_LANGUAGES = ['ar', 'en'] as const;
export type CampaignLanguage = (typeof CAMPAIGN_LANGUAGES)[number];

/**
 * Research R4 / rules 14–16: why a matched patient gets no campaign message — most telling first (the order the counts
 * and badges are listed in).
 */
export const EXCLUSION_ORDER: readonly CampaignExclusion[] = [
  'no_marketing_consent',
  'channel_opted_out',
  'no_recipient',
  'already_contacted_today',
  'patient_inactive',
];

/** Rule 12: a campaign's name (default `<segment name> — <YYYY-MM-DD>`). */
export const NAME_MAX = 120;

/** What a dry run or a creation may carry (mass-assignment guard), and what each language part may. */
export const CAMPAIGN_INPUT_FIELDS = ['name', 'channel', 'content', 'start_at'] as const;
export const PART_FIELDS = ['template_id', 'body', 'subject', 'custom_message'] as const;

/** contracts/endpoints.md: list pages (`take` 1–100, 25 by default) — campaigns and their recipients. */
export const CAMPAIGN_PAGE_SIZE = 25;

/** FR-020: a campaign's messages counted by status, in their lifecycle order (every status present, 0 when none). */
export const MESSAGE_STATUS_ORDER: readonly MessageStatus[] = ['queued', 'sent', 'delivered', 'read', 'failed', 'skipped'];

/** The audit entity of a campaign (registry `campaigns`; the creation is recorded by the service). */
export const CAMPAIGN_ENTITY_TYPE = 'campaign';

/** Research R9: one runner per organisation at a time (a minute's tick, a little less). */
export const RUNNER_LOCK_TTL_MS = 55_000;
export const runnerLockKey = (organization_id: string) => `campaign:org:${organization_id}`;
