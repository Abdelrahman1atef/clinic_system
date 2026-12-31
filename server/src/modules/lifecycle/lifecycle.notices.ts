import i18next from 'i18next';
import { logger } from '../../config/logger';
import { claimOnce, releaseClaim } from '../../shared/lock';
import { sendMail } from '../../shared/mailer';
import { appUrlFor } from '../../shared/app-url';
import { runAsOrganization } from '../../shared/request-context';
import * as notificationService from '../notification/notification.service';
import * as repo from './lifecycle.repository';

/**
 * 034 (MVP v1.30 §25 L3, L6–L8, L11, L17): what a clinic is told about its data lifecycle — in the bell (stored, each
 * reader's language) and by e-mail in the clinic's language with a link to the page on the clinic's own address. A
 * notice with a `claim` key is sent once (Redis `SET NX`), so a rerun of the daily job never repeats it.
 */
export type LifecycleNotice =
  | 'export_ready'
  | 'export_failed'
  | 'deletion_scheduled'
  | 'deletion_reminder'
  | 'deletion_cancelled'
  | 'data_request_due'
  | 'data_request_overdue'
  | 'domain_disabled';

const CLAIM_TTL_SECONDS = 400 * 24 * 60 * 60;

/** Who hears what: the Owners, plus Admins for data requests (they handle them too). */
const AUDIENCE: Record<LifecycleNotice, readonly string[]> = {
  export_ready: ['owner'],
  export_failed: ['owner'],
  deletion_scheduled: ['owner'],
  deletion_reminder: ['owner'],
  deletion_cancelled: ['owner'],
  data_request_due: ['owner', 'admin'],
  data_request_overdue: ['owner', 'admin'],
  domain_disabled: ['owner'],
};

const PAGE: Record<LifecycleNotice, string> = {
  export_ready: '/admin/clinic-data',
  export_failed: '/admin/clinic-data',
  deletion_scheduled: '/admin/clinic-data',
  deletion_reminder: '/admin/clinic-data',
  deletion_cancelled: '/admin/clinic-data',
  data_request_due: '/admin/data-requests',
  data_request_overdue: '/admin/data-requests',
  domain_disabled: '/admin/address',
};

export const notifyClinic = async (
  organization_id: string,
  notice: LifecycleNotice,
  params: Record<string, string | number> = {},
  claim?: string
): Promise<boolean> => {
  const claimKey = claim ? `lifecycle:notice:${organization_id}:${notice}:${claim}` : null;
  let claimToken: string | null = null;
  if (claimKey) {
    try {
      claimToken = await claimOnce(claimKey, CLAIM_TTL_SECONDS * 1000);
      if (!claimToken) return false;
    } catch (err) {
      logger.warn('Lifecycle notice claim failed', { organization_id, notice, error: (err as Error).message });
      return false;
    }
  }
  return runAsOrganization(organization_id, async () => {
    const [recipients, locale] = await Promise.all([repo.findRecipients(organization_id, AUDIENCE[notice]), repo.findLocale(organization_id)]);
    if (!recipients.length) return false;
    const key = `notification.lifecycle_${notice}`;
    try {
      await notificationService.createForUsers(
        recipients.map((r) => r.id),
        { organization_id, type: 'system', title_key: `${key}.title`, body_key: `${key}.body`, params, action_url: PAGE[notice], event_key: null }
      );
    } catch (err) {
      // Nothing was told: give the claim back so the next run sends it (else it would be lost for the claim's lifetime).
      if (claimKey && claimToken) await releaseClaim(claimKey, claimToken).catch(() => undefined);
      throw err;
    }
    const t = i18next.getFixedT(locale === 'en' ? 'en' : 'ar');
    const options = { ...params, interpolation: { escapeValue: false } };
    const link = `${await appUrlFor(organization_id)}${PAGE[notice]}`;
    for (const recipient of recipients) {
      // 064: a member the clinic holds without an address cannot be told by mail.
      if (!recipient.email) continue;
      try {
        await sendMail({ to: recipient.email, subject: t(`${key}.title`, options), text: [t(`${key}.body`, options), '', link].join('\n'), kind: `lifecycle_${notice}` });
      } catch (err) {
        logger.warn('Lifecycle notice e-mail failed', { organization_id, notice, error: (err as Error).message });
      }
    }
    return true;
  });
};
