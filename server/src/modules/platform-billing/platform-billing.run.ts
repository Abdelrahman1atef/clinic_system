import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { reportError } from '../../shared/error-tracking';
import { tryLock, unlock } from '../../shared/lock';
import { logEvent } from '../../shared/log/events';
import * as subscriptionService from '../subscription/subscription.service';
import * as repo from './platform-billing.repository';

/**
 * 032 (MVP v1.27 §25 rules B7–B12, B16; research R9): the hourly billing run — renewals at the period end, retries on
 * their day, the grace warning and the suspension, overdue bank-transfer invoices, card-expiry reminders and pending
 * e-invoices. Each step acts on one subscription in its clinic's context and is safe to repeat: a step that finds the
 * subscription already moved does nothing, and notices are claimed once. One run at a time (a Redis lock); a failing
 * item is logged and reported, never stops the rest.
 */
const LOCK_KEY = 'billing:tick:lock';
const LOCK_MS = 50 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface BillingRunResult {
  renewed: number;
  invoiced: number;
  failed: number;
  recovered: number;
  warned: number;
  suspended: number;
  canceled: number;
  overdue: number;
  reminded: number;
  einvoices: number;
  errors: number;
  skipped_locked?: true;
}

/** The moment a card stops working: the first instant after its expiry month. */
const expiresAt = (card: { exp_month: number; exp_year: number }) => new Date(Date.UTC(card.exp_year, card.exp_month, 1));

export const runBillingTick = async (now: Date = new Date()): Promise<BillingRunResult> => {
  const result: BillingRunResult = { renewed: 0, invoiced: 0, failed: 0, recovered: 0, warned: 0, suspended: 0, canceled: 0, overdue: 0, reminded: 0, einvoices: 0, errors: 0 };
  const token = await tryLock(LOCK_KEY, LOCK_MS);
  if (!token) return { ...result, skipped_locked: true };
  const each = async <T>(items: T[], step: (item: T) => Promise<void>) => {
    for (const item of items) {
      try {
        await step(item);
      } catch (err) {
        result.errors += 1;
        logger.error('Billing run step failed', { error: (err as Error).message });
        void reportError(err as Error, { extra: { job: 'billing:tick' } });
      }
    }
  };
  try {
    await each(await repo.dueRenewals(now), async (sub) => {
      const outcome = await subscriptionService.renew(sub.id, sub.organization_id, now);
      if (outcome === 'renewed') result.renewed += 1;
      else if (outcome === 'invoiced') result.invoiced += 1;
      else if (outcome === 'failed') result.failed += 1;
      else if (outcome === 'canceled') result.canceled += 1;
    });
    await each(await repo.dueRetries(now), async (sub) => {
      const outcome = await subscriptionService.retryCharge(sub.id, sub.organization_id, now);
      if (outcome === 'recovered') result.recovered += 1;
      else if (outcome === 'failed') result.failed += 1;
    });
    await each(await repo.graceEndingTomorrow(now, env.BILLING_GRACE_DAYS), async (sub) => {
      if (await subscriptionService.warnGraceEnding(sub.id, sub.organization_id)) result.warned += 1;
    });
    await each(await repo.graceEnded(now, env.BILLING_GRACE_DAYS), async (sub) => {
      if ((await subscriptionService.endGrace(sub.id, sub.organization_id, now)) === 'suspended') result.suspended += 1;
    });
    await each(await repo.overdueBankInvoices(now), async (invoice) => {
      if (invoice.subscription_id && (await subscriptionService.markOverdue(invoice.subscription_id, invoice.organization_id, now)) === 'past_due') result.overdue += 1;
    });
    // Rule B11: 30 days ahead, then 7 — a card first seen inside 7 days gets the 7-day reminder only.
    const live = (await repo.expiringCards(now, 30)).filter((card) => expiresAt(card) > now);
    await each(live, async (card) => {
      const days = expiresAt(card).getTime() - now.getTime() <= 7 * DAY_MS ? 7 : expiresAt(card).getTime() - now.getTime() <= 30 * DAY_MS ? 30 : null;
      if (days && (await subscriptionService.remindExpiringCard(card, days))) result.reminded += 1;
    });
    await each(await repo.pendingEInvoices(), async (invoice) => {
      await subscriptionService.retryEInvoice(invoice.id, invoice.organization_id);
      result.einvoices += 1;
    });
    await each(await repo.pendingCreditNotes(), async (note) => {
      await subscriptionService.retryEInvoice(note.invoice_id, note.organization_id, note.id);
      result.einvoices += 1;
    });
  } finally {
    await unlock(LOCK_KEY, token).catch(() => undefined);
  }
  logEvent('billing.run', { renewed: result.renewed, failed: result.failed, suspended: result.suspended, canceled: result.canceled, recovered: result.recovered, errors: result.errors });
  return result;
};
