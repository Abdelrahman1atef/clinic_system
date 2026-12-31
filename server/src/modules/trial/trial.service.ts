import i18next from 'i18next';
import type { OrganizationStatus } from '@prisma/client';
import { logger } from '../../config/logger';
import { env } from '../../config/env';
import redis from '../../config/redis';
import { sendMail } from '../../shared/mailer';
import { runAsOrganization } from '../../shared/request-context';
import * as notificationService from '../notification/notification.service';
import * as platformAuditService from '../platform-audit/platform-audit.service';
import * as tenantService from '../platform-tenant/platform-tenant.service';
import * as supportSessionService from '../support-session/support-session.service';
import * as leadService from '../lead/lead.service';
import * as signupService from '../signup/signup.service';
import * as siteEventService from '../site-event/site-event.service';
import * as repo from './trial.repository';

/**
 * 028 (US6, MVP v1.23 section 25 P41-P43, research R4): the daily trial run. A trial lasts through its end day; the next
 * run moves the clinic to `past_due` (cause `trial_ended`), and after `TRIAL_GRACE_DAYS` more days to `suspended` (same
 * cause). Nothing is ever cancelled by the job. Owners are told 3 days before the end, on the last day, and the day before
 * the grace ends, with the date patient reminders stop. Every step is idempotent: a rerun at the same moment changes and
 * sends nothing more.
 */
const DAY_MS = 24 * 60 * 60 * 1000;
const NOTICE_TTL_SECONDS = 100 * 24 * 60 * 60;
export const NOTICE_DAYS_BEFORE = 3;

export type TrialNotice = 'trial_ending' | 'trial_last_day' | 'trial_grace_end';

const dayOf = (at: Date): number => Math.floor(at.getTime() / DAY_MS);
const isoOfDay = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10);

export interface TrialRunResult {
  noticed: number;
  past_due: number;
  suspended: number;
}

type TrialRow = Awaited<ReturnType<typeof repo.findInTrial>>[number];

/** Claims one notice for one trial (`SET NX`); true only for the first caller. A Redis failure sends nothing. */
const claim = async (organization_id: string, notice: TrialNotice, marker: number): Promise<boolean> => {
  try {
    return (await redis.set(`trial:notice:${organization_id}:${notice}:${marker}`, '1', 'EX', NOTICE_TTL_SECONDS, 'NX')) === 'OK';
  } catch (err) {
    logger.warn('Trial notice claim failed', { organization_id, error: (err as Error).message });
    return false;
  }
};

const notify = async (org: TrialRow, notice: TrialNotice, params: { date: string; stop_date: string }): Promise<void> => {
  const owners = await repo.findOwners(org.id);
  const keyOf = `notification.${notice}`;
  await runAsOrganization(org.id, () =>
    notificationService.createForUsers(
      owners.map((o) => o.id),
      { organization_id: org.id, type: 'system', title_key: `${keyOf}.title`, body_key: `${keyOf}.body`, params, action_url: '/admin/plan', event_key: null }
    )
  );
  const t = i18next.getFixedT(org.locale === 'ar' ? 'ar' : 'en');
  const options = { ...params, interpolation: { escapeValue: false } };
  for (const owner of owners) {
    // 064: a member the clinic holds without an address cannot be told by mail.
    if (!owner.email) continue;
    await sendMail({ to: owner.email, subject: t(`mail.${notice}_subject`, options), text: t(`mail.${notice}_body`, options), kind: notice });
  }
};

const audit = (organization_id: string, from: OrganizationStatus, to: OrganizationStatus, reason: string) =>
  platformAuditService.record({
    action: 'trial.transition',
    target_type: 'organization',
    target_id: organization_id,
    organization_id,
    reason,
    outcome: 'success',
    changes: { from_status: from, to_status: to },
  });

const processOne = async (org: TrialRow, now: Date, result: TrialRunResult): Promise<void> => {
  const grace = env.TRIAL_GRACE_DAYS;
  const today = dayOf(now);
  let status: OrganizationStatus = org.status;
  let changedDay = dayOf(org.status_changed_at ?? now);

  if (status === 'trialing' && org.trial_ends_at && today > dayOf(org.trial_ends_at)) {
    if (await tenantService.moveStatus(org.id, 'trialing', 'past_due', 'Trial ended', null, { cause: 'trial_ended', at: now })) {
      await audit(org.id, 'trialing', 'past_due', 'Trial ended');
      result.past_due += 1;
      status = 'past_due';
      changedDay = today;
    } else return;
  }

  if (status === 'past_due' && today - changedDay >= grace) {
    if (await tenantService.moveStatus(org.id, 'past_due', 'suspended', 'Trial grace period ended', null, { cause: 'trial_ended', at: now })) {
      await audit(org.id, 'past_due', 'suspended', 'Trial grace period ended');
      result.suspended += 1;
    }
    return;
  }

  const endDay = org.trial_ends_at ? dayOf(org.trial_ends_at) : changedDay;
  let notice: TrialNotice | null = null;
  let stopDay = endDay + 1 + grace;
  if (status === 'trialing') {
    const left = endDay - today;
    notice = left === NOTICE_DAYS_BEFORE ? 'trial_ending' : left === 0 ? 'trial_last_day' : null;
  } else if (status === 'past_due' && grace >= 1 && today - changedDay === grace - 1) {
    notice = 'trial_grace_end';
    stopDay = changedDay + grace;
  }
  if (notice && (await claim(org.id, notice, endDay))) {
    await notify(org, notice, { date: isoOfDay(endDay), stop_date: isoOfDay(stopDay) });
    result.noticed += 1;
  }
};

/** One daily run at `now`; a failing clinic is logged and the rest continue. */
export const runDaily = async (now: Date = new Date()): Promise<TrialRunResult> => {
  const result: TrialRunResult = { noticed: 0, past_due: 0, suspended: 0 };
  for (const org of await repo.findInTrial()) {
    try {
      await processOne(org, now, result);
    } catch (err) {
      logger.error('Trial run failed for a clinic', { organization_id: org.id, error: (err as Error).message });
    }
  }
  // 028 (US8): the same daily run expires unanswered support requests and closes support sessions past their end.
  try {
    await supportSessionService.sweep(now);
  } catch (err) {
    logger.error('Support session sweep failed', { error: (err as Error).message });
  }
  // 028 (US12, FR-056a): the same run anonymises leads that never became a clinic and have been quiet for the retention period.
  try {
    await leadService.anonymiseDue(now);
  } catch (err) {
    logger.error('Lead anonymisation failed', { error: (err as Error).message });
  }
  // 031 (MVP v1.26 §26 G20–G21): expired sign-up links and site events older than 13 months.
  try {
    await signupService.cleanupExpired(now);
    await siteEventService.cleanup(now);
  } catch (err) {
    logger.error('Public-site cleanup failed', { error: (err as Error).message });
  }
  return result;
};
