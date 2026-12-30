import i18next from 'i18next';
import { logger } from '../../config/logger';
import { claimOnce, releaseClaim } from '../../shared/lock';
import { sendMail } from '../../shared/mailer';
import { appUrlFor } from '../../shared/app-url';
import * as notificationService from '../notification/notification.service';
import * as repo from './clinic-einvoice.repository';

/**
 * 063 (spec FR-018, FR-019, FR-023): what the clinic is told about its e-invoices - in the bell (stored, each reader's language) and by e-mail in the
 * clinic's language, to the Owners and Admins. A notice with a `claim` is sent once per claim (Redis `SET NX`), so a rerun of the tick never repeats it.
 * Messages carry counts and names of things, never a key, a secret or a document.
 */
export type EInvoiceNotice = 'deadline_near' | 'deadline_passed' | 'rejected' | 'certificate_expiring' | 'certificate_refused';

const AUDIENCE = ['owner', 'admin'] as const;
const PAGE = '/admin/einvoicing';
const CLAIM_TTL_SECONDS = 60 * 24 * 60 * 60;

/** Must be called inside `runAsOrganization`. Returns whether anything was sent. */
export const notifyEInvoice = async (organization_id: string, notice: EInvoiceNotice, params: Record<string, string | number> = {}, claim?: string): Promise<boolean> => {
  const claimKey = claim ? `einvoice:notice:${organization_id}:${notice}:${claim}` : null;
  let claimToken: string | null = null;
  if (claimKey) {
    try {
      claimToken = await claimOnce(claimKey, CLAIM_TTL_SECONDS * 1000);
      if (!claimToken) return false;
    } catch (err) {
      logger.warn('E-invoice notice claim failed', { organization_id, notice, error: (err as Error).message });
      return false;
    }
  }
  const [recipients, locale] = await Promise.all([repo.findRecipients(organization_id, AUDIENCE), repo.findOrganizationLocale(organization_id)]);
  if (!recipients.length) return false;
  const key = `notification.einvoice_${notice}`;
  try {
    await notificationService.createForUsers(
      recipients.map((r) => r.id),
      { organization_id, type: 'system', title_key: `${key}.title`, body_key: `${key}.body`, params, action_url: PAGE, event_key: null }
    );
  } catch (err) {
    // Nothing was told: give the claim back so the next run sends it.
    if (claimKey && claimToken) await releaseClaim(claimKey, claimToken).catch(() => undefined);
    throw err;
  }
  const t = i18next.getFixedT(locale === 'en' ? 'en' : 'ar');
  const options = { ...params, interpolation: { escapeValue: false } };
  const link = `${await appUrlFor(organization_id)}${PAGE}`;
  for (const recipient of recipients) {
    // 064: a member the clinic holds without an address cannot be told by mail; the notice is still recorded.
    if (!recipient.email) continue;
    try {
      await sendMail({ to: recipient.email, subject: t(`${key}.title`, options), text: [t(`${key}.body`, options), '', link].join('\n'), kind: `einvoice_${notice}` });
    } catch (err) {
      logger.warn('E-invoice notice e-mail failed', { organization_id, notice, error: (err as Error).message });
    }
  }
  return true;
};
