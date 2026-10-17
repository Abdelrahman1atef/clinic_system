import type { CampaignCancelReason, CampaignExclusion, CampaignRecipientStatus, CampaignStatus, MessageChannel, MessageStatus, Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { PERSON_SELECT } from '../../shared/person';
import { JOB_STATUSES } from '../../shared/tenant-status';
import { organizationsForJob } from '../../shared/jobs';

/**
 * 024 (MVP v1.19 §14 rules 12–18, data-model.md *campaigns*, *campaign_recipients*): campaign rows and their recipients.
 * Every status move is a conditional update (`WHERE status = <from>`), so two runners — or a runner and a user — can never
 * both move the same campaign or recipient (§18); the database's unique keys decide the rest.
 */

const CAMPAIGN_SELECT = {
  id: true,
  organization_id: true,
  segment_id: true,
  name: true,
  filters: true,
  channel: true,
  content: true,
  status: true,
  scheduled_at: true,
  started_at: true,
  completed_at: true,
  cancelled_at: true,
  cancel_reason: true,
  matched_count: true,
  eligible_count: true,
  excluded_counts: true,
  created_at: true,
  segment: { select: { id: true, name: true, deleted_at: true } },
  creator: { select: PERSON_SELECT },
  canceller: { select: PERSON_SELECT },
  _count: { select: { recipients: { where: { status: 'released' } } } },
} satisfies Prisma.CampaignSelect;

export type CampaignRow = Prisma.CampaignGetPayload<{ select: typeof CAMPAIGN_SELECT }>;

export interface CampaignData {
  organization_id: string;
  segment_id: string;
  name: string;
  filters: Prisma.InputJsonValue;
  channel: MessageChannel;
  content: Prisma.InputJsonValue;
  scheduled_at: Date;
  created_by: string;
}

/** Rule 12: a new campaign, `scheduled`. */
export const create = (data: CampaignData) => prisma.campaign.create({ data, select: CAMPAIGN_SELECT });

/** A campaign of the organisation (another organisation's looks absent). */
export const findById = (id: string, organization_id: string) => prisma.campaign.findFirst({ where: { id, organization_id }, select: CAMPAIGN_SELECT });

// ---- following and stopping (US5, FR-019, FR-020) -------------------------------------------------------------------

export interface CampaignListQuery {
  status?: CampaignStatus;
  skip: number;
  take: number;
}

/** FR-020: the organisation's campaigns, newest first, one page — and how many there are. */
export const list = (organization_id: string, query: CampaignListQuery) => {
  const where: Prisma.CampaignWhereInput = { organization_id, ...(query.status ? { status: query.status } : {}) };
  return Promise.all([
    prisma.campaign.findMany({ where, select: CAMPAIGN_SELECT, orderBy: [{ created_at: 'desc' }, { id: 'desc' }], skip: query.skip, take: query.take }),
    prisma.campaign.count({ where }),
  ]);
};

/** FR-020: the campaigns' messages counted by status (one query for a page of campaigns). */
export const messageCounts = async (campaign_ids: readonly string[]): Promise<{ campaign_id: string; status: MessageStatus; count: number }[]> => {
  if (campaign_ids.length === 0) return [];
  const rows = await prisma.message.groupBy({ by: ['campaign_id', 'status'], where: { campaign_id: { in: [...campaign_ids] } }, _count: { _all: true } });
  return rows.filter((r) => r.campaign_id !== null).map((r) => ({ campaign_id: r.campaign_id as string, status: r.status, count: r._count._all }));
};

const RECIPIENT_SELECT = {
  id: true,
  status: true,
  exclusion: true,
  released_at: true,
  patient: { select: { id: true, patient_number: true, first_name: true, middle_name: true, last_name: true, first_name_ar: true, middle_name_ar: true, last_name_ar: true } },
  message: { select: { id: true, status: true, sent_at: true, delivered_at: true, read_at: true, failed_at: true, error_message: true } },
} satisfies Prisma.CampaignRecipientSelect;

export type RecipientRow = Prisma.CampaignRecipientGetPayload<{ select: typeof RECIPIENT_SELECT }>;

export interface RecipientQuery {
  status?: CampaignRecipientStatus;
  skip: number;
  take: number;
}

/** FR-020: a campaign's recipients by patient number, one page, optionally of one state — and how many there are. */
export const recipients = (campaign_id: string, query: RecipientQuery) => {
  const where: Prisma.CampaignRecipientWhereInput = { campaign_id, ...(query.status ? { status: query.status } : {}) };
  return Promise.all([
    prisma.campaignRecipient.findMany({
      where,
      select: RECIPIENT_SELECT,
      orderBy: [{ patient: { patient_number: 'asc' } }, { id: 'asc' }],
      skip: query.skip,
      take: query.take,
    }),
    prisma.campaignRecipient.count({ where }),
  ]);
};

/**
 * Rule 18 / research R13: `scheduled` or `sending` → `cancelled` by a user, in one conditional update (a runner starting
 * or completing it at the same moment cannot both win); `false` when it had already moved out of those states.
 */
export const cancelByUser = async (id: string, organization_id: string, user_id: string, now: Date, from: readonly CampaignStatus[]): Promise<boolean> =>
  (
    await prisma.campaign.updateMany({
      where: { id, organization_id, status: { in: [...from] } },
      data: { status: 'cancelled', cancelled_at: now, cancelled_by: user_id, cancel_reason: 'user' },
    })
  ).count === 1;

/**
 * 027 (MVP v1.22 §25 P11): the platform cancelled the clinic — its scheduled and sending campaigns end, with no user
 * behind it. Returns how many were cancelled. (A merely suspended clinic's campaigns are untouched: the runner skips
 * the organisation and they carry on after reactivation.)
 */
export const cancelAllForOrganization = async (organization_id: string, now: Date): Promise<number> =>
  (
    await prisma.campaign.updateMany({
      where: { organization_id, status: { in: ['scheduled', 'sending'] } },
      data: { status: 'cancelled', cancelled_at: now, cancel_reason: 'organization_cancelled' },
    })
  ).count;

// ---- the runner (research R9) -------------------------------------------------------------------------------------

/** The active organisations with a campaign due to start (`scheduled_at` reached) or sending — their zone and window. */
export const findOrganizationsWithWork = (now: Date) =>
  organizationsForJob({
    where: { status: { in: [...JOB_STATUSES] }, campaigns: { some: { OR: [{ status: 'scheduled', scheduled_at: { lte: now } }, { status: 'sending' }] } } },
    select: { id: true, timezone: true, marketing_window_start: true, marketing_window_end: true },
    orderBy: { created_at: 'asc' },
  });

export type RunnerOrganization = Awaited<ReturnType<typeof findOrganizationsWithWork>>[number];

const RUN_SELECT = { id: true, name: true, filters: true, channel: true, content: true, created_by: true } satisfies Prisma.CampaignSelect;

export type DueCampaign = Prisma.CampaignGetPayload<{ select: typeof RUN_SELECT }>;

/** Rule 15: the organisation's campaigns due to start, the earliest first. */
export const findDue = (organization_id: string, now: Date) =>
  prisma.campaign.findMany({
    where: { organization_id, status: 'scheduled', scheduled_at: { lte: now } },
    select: RUN_SELECT,
    orderBy: [{ scheduled_at: 'asc' }, { created_at: 'asc' }, { id: 'asc' }],
  });

/** What the start stores: the counts of the evaluation (data-model `matched_count`, `eligible_count`, `excluded_counts`). */
export interface StartCounts {
  matched_count: number;
  eligible_count: number;
  excluded_counts: Partial<Record<CampaignExclusion, number>>;
}

export interface RecipientSeed {
  patient_id: string;
  status: Extract<CampaignRecipientStatus, 'pending' | 'excluded'>;
  exclusion: CampaignExclusion | null;
}

/**
 * Rule 15: `scheduled → sending` with the counts, and every matched patient as a recipient, in one transaction (a crash
 * never leaves a sending campaign without its recipients). `false` when it was no longer scheduled (cancelled meanwhile,
 * or another runner started it).
 */
export const start = (id: string, now: Date, counts: StartCounts, recipients: readonly RecipientSeed[]) =>
  prisma.$transaction(
    async (tx) => {
      const moved = await tx.campaign.updateMany({
        where: { id, status: 'scheduled' },
        data: { status: 'sending', started_at: now, ...counts, excluded_counts: counts.excluded_counts as Prisma.InputJsonValue },
      });
      if (moved.count === 0) return false;
      await tx.campaignRecipient.createMany({ data: recipients.map((r) => ({ campaign_id: id, ...r })), skipDuplicates: true });
      return true;
    },
    { timeout: 60_000 }
  );

/** Rule 15: the system cancels a campaign at its start (no user — `cancelled_by` empty); `false` when it was not scheduled. */
export const cancelAtStart = async (id: string, now: Date, reason: CampaignCancelReason, counts: StartCounts | null): Promise<boolean> =>
  (
    await prisma.campaign.updateMany({
      where: { id, status: 'scheduled' },
      data: {
        status: 'cancelled',
        cancelled_at: now,
        cancelled_by: null,
        cancel_reason: reason,
        ...(counts ? { ...counts, excluded_counts: counts.excluded_counts as Prisma.InputJsonValue } : {}),
      },
    })
  ).count === 1;

const PENDING_SELECT = {
  id: true,
  patient_id: true,
  campaign: { select: { id: true, channel: true, content: true, created_by: true } },
} satisfies Prisma.CampaignRecipientSelect;

export type PendingRecipient = Prisma.CampaignRecipientGetPayload<{ select: typeof PENDING_SELECT }>;

/**
 * Rule 16: at most `take` pending recipients of the organisation's sending campaigns — the oldest campaign first, then
 * by patient number.
 */
export const findPending = async (organization_id: string, take: number): Promise<PendingRecipient[]> =>
  take <= 0
    ? []
    : prisma.campaignRecipient.findMany({
        where: { status: 'pending', campaign: { organization_id, status: 'sending' } },
        select: PENDING_SELECT,
        orderBy: [{ campaign: { started_at: 'asc' } }, { campaign: { created_at: 'asc' } }, { campaign_id: 'asc' }, { patient: { patient_number: 'asc' } }, { id: 'asc' }],
        take,
      });

/** `pending → released` with its message; `false` when another runner moved it first. */
export const release = async (id: string, message_id: string, now: Date): Promise<boolean> =>
  (await prisma.campaignRecipient.updateMany({ where: { id, status: 'pending' }, data: { status: 'released', message_id, released_at: now } })).count === 1;

/** `pending → excluded` with the reason; `false` when another runner moved it first. */
export const exclude = async (id: string, exclusion: CampaignExclusion): Promise<boolean> =>
  (await prisma.campaignRecipient.updateMany({ where: { id, status: 'pending' }, data: { status: 'excluded', exclusion } })).count === 1;

/** The excluded recipients of a campaign counted by reason (the start's and the releases'). */
export const countExclusions = async (campaign_id: string): Promise<Partial<Record<CampaignExclusion, number>>> => {
  const rows = await prisma.campaignRecipient.groupBy({ by: ['exclusion'], where: { campaign_id, status: 'excluded' }, _count: { _all: true } });
  return Object.fromEntries(rows.filter((r) => r.exclusion !== null).map((r) => [r.exclusion as CampaignExclusion, r._count._all]));
};

/** data-model `excluded_counts`: kept current as recipients are excluded at release. */
export const storeExcludedCounts = (campaign_id: string, excluded_counts: Partial<Record<CampaignExclusion, number>>) =>
  prisma.campaign.update({ where: { id: campaign_id }, data: { excluded_counts: excluded_counts as Prisma.InputJsonValue }, select: { id: true } });

/** Rule 16: the organisation's sending campaigns with no recipient pending any more. */
export const findFinished = (organization_id: string) =>
  prisma.campaign.findMany({
    where: { organization_id, status: 'sending', recipients: { none: { status: 'pending' } } },
    select: { id: true, name: true, created_by: true },
    orderBy: [{ started_at: 'asc' }, { id: 'asc' }],
  });

/** `sending → completed`; `false` when a user cancelled it (or another runner completed it) first. */
export const complete = async (id: string, now: Date): Promise<boolean> =>
  (await prisma.campaign.updateMany({ where: { id, status: 'sending' }, data: { status: 'completed', completed_at: now, hold_reason: null, held_at: null } })).count === 1;

/** 028 (§25 P37): the organisation's sending campaigns wait for message quota (`hold_reason = plan_limit`). */
export const holdSending = async (organization_id: string, now: Date): Promise<number> =>
  (await prisma.campaign.updateMany({ where: { organization_id, status: 'sending', hold_reason: null }, data: { hold_reason: 'plan_limit', held_at: now } })).count;

/** 028: quota is back (a new month, an upgrade or an override) — the held campaigns carry on. */
export const clearHolds = async (organization_id: string): Promise<number> =>
  (await prisma.campaign.updateMany({ where: { organization_id, hold_reason: { not: null } }, data: { hold_reason: null, held_at: null } })).count;

/** How many recipients were released and excluded (the completion notification's totals). */
export const recipientTotals = async (campaign_id: string): Promise<{ released: number; excluded: number }> => {
  const rows = await prisma.campaignRecipient.groupBy({ by: ['status'], where: { campaign_id }, _count: { _all: true } });
  const of = (status: CampaignRecipientStatus) => rows.find((r) => r.status === status)?._count._all ?? 0;
  return { released: of('released'), excluded: of('excluded') };
};
