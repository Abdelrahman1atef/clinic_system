import type { BadgeVariant } from '@clinic/ui';
import type { EInvoiceStatus, InvoiceStatus, SubscriptionStatus } from '../../api/billing';
import { dateLocale } from '@clinic/ui/date-locale';

/** 032: shared formatting of the console's billing screens. */
export const SUBSCRIPTION_BADGE: Record<SubscriptionStatus, BadgeVariant> = { incomplete: 'neutral', active: 'success', past_due: 'warning', unpaid: 'danger', canceled: 'neutral' };
export const INVOICE_BADGE: Record<InvoiceStatus, BadgeVariant> = { draft: 'neutral', issued: 'warning', paid: 'success', void: 'neutral' };
export const EINVOICE_BADGE: Record<EInvoiceStatus, BadgeVariant> = { pending: 'warning', cleared: 'success', reported: 'success', rejected: 'danger' };

export const sar = (value: string | number, language: string) =>
  new Intl.NumberFormat(language === 'ar' ? 'ar-SA-u-nu-arab' : 'en-GB', { style: 'currency', currency: 'SAR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value) || 0);

export const day = (iso: string | null | undefined, language: string) => (iso ? new Date(iso).toLocaleDateString(dateLocale(language)) : '—');

export const nameOf = (item: { name: string; name_ar?: string | null }, language: string) => (language === 'ar' && item.name_ar ? item.name_ar : item.name);
