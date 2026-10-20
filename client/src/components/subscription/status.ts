import type { BadgeVariant } from '../ui';
import type { InvoiceRow, PlanBrief, SubscriptionStatus } from '../../api/subscription';
import { dateLocale } from '../../utils/date';

/** 032: badge colours and small shared helpers of the Subscription page. */
export const STATUS_BADGE: Record<SubscriptionStatus, BadgeVariant> = {
  incomplete: 'neutral',
  active: 'success',
  past_due: 'warning',
  unpaid: 'danger',
  canceled: 'neutral',
};

export const INVOICE_BADGE: Record<InvoiceRow['status'], BadgeVariant> = { draft: 'neutral', issued: 'warning', paid: 'success', void: 'neutral' };

export const planName = (plan: PlanBrief, language: string) => (language === 'ar' ? plan.name_ar || plan.name : plan.name);

export const dateOf = (iso: string | null | undefined, language: string) => (iso ? new Date(iso).toLocaleDateString(dateLocale(language)) : '—');

/** Sends the browser to the payment gateway's own page (card details are never typed into this app — rule B4). */
export const goToGateway = (url: string) => window.location.assign(url);
