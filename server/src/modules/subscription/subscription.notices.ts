import i18next from 'i18next';
import { logger } from '../../config/logger';
import { claimOnce } from '../../shared/lock';
import { sendMail } from '../../shared/mailer';
import * as notificationService from '../notification/notification.service';
import * as repo from './subscription.repository';

/**
 * 032 (MVP v1.27 §25 rules B8–B12; research R12): what the clinic's Owners are told about their subscription — in the
 * bell (stored, in each reader's language) and by e-mail in the clinic's language, each linking to *Subscription*.
 * A notice with a `claim` key is sent once (Redis `SET NX`), so a rerun of the billing run never repeats it.
 */
export type BillingNotice =
  | 'payment_succeeded'
  | 'payment_failed'
  | 'retry_failed'
  | 'retries_exhausted'
  | 'hard_declined'
  | 'card_expiring'
  | 'grace_ending'
  | 'suspended_unpaid'
  | 'bank_invoice_issued'
  | 'bank_invoice_overdue'
  | 'subscription_ended';

const CLAIM_TTL_SECONDS = 400 * 24 * 60 * 60;
const ACTION_URL = '/admin/subscription';

export const notifyOwners = async (organization_id: string, notice: BillingNotice, params: Record<string, string | number> = {}, claim?: string): Promise<boolean> => {
  if (claim) {
    try {
      if (!(await claimOnce(`billing:notice:${organization_id}:${notice}:${claim}`, CLAIM_TTL_SECONDS * 1000))) return false;
    } catch (err) {
      logger.warn('Billing notice claim failed', { organization_id, notice, error: (err as Error).message });
      return false;
    }
  }
  const [owners, org] = await Promise.all([repo.findOwners(organization_id), repo.findOrganization(organization_id)]);
  if (!owners.length) return false;
  await notificationService.createForUsers(
    owners.map((o) => o.id),
    { organization_id, type: 'system', title_key: `notification.billing_${notice}.title`, body_key: `notification.billing_${notice}.body`, params, action_url: ACTION_URL, event_key: null }
  );
  const t = i18next.getFixedT(org?.locale === 'en' ? 'en' : 'ar');
  const options = { ...params, interpolation: { escapeValue: false } };
  for (const owner of owners) {
    try {
      // 064: a member the clinic holds without an address cannot be told by mail.
      if (!owner.email) continue;
      await sendMail({ to: owner.email, subject: t(`mail.billing_${notice}_subject`, options), text: t(`mail.billing_${notice}_body`, options), kind: `billing_${notice}` });
    } catch (err) {
      logger.warn('Billing notice e-mail failed', { organization_id, notice, error: (err as Error).message });
    }
  }
  return true;
};
