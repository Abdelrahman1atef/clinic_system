import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, type SeededContext } from '../setup/auth';
import { bustStatus } from '../../src/shared/tenant-status';
import { runBillingTick } from '../../src/modules/platform-billing/platform-billing.run';
import { tryLock, unlock } from '../../src/shared/lock';

/**
 * 032 (MVP v1.27 §25 rules B7–B12, B14; research R9): the hourly billing run on one clinic's life — a renewal, a failing
 * card through every retry to the suspension (each notice once), paying while suspended, a cancellation at the period
 * end, a bank-transfer invoice going overdue, and card-expiry reminders. Every run is repeatable.
 */
const API = '/api/v1';
const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

const payOnPage = async (checkoutUrl: string, card: string) => {
  const url = new URL(checkoutUrl);
  expect((await request(app).post(`${url.pathname}${url.search}`).type('form').send({ card })).status).toBe(303);
};

describe('billing run', () => {
  let ctx: SeededContext;
  let token: string;
  let planId: string;
  const live = () => prisma.subscription.findFirstOrThrow({ where: { organization_id: ctx.organizationId, status: { not: 'canceled' } } });
  const org = () => prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
  const notices = (kind: string) => prisma.notification.count({ where: { organization_id: ctx.organizationId, title_key: `notification.billing_${kind}.title` } });
  const setCard = async (card: string) => payOnPage((await request(app).post(`${API}/subscription/card`).set(bearer(token))).body.data.checkout_url, card);

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    planId = (await prisma.plan.create({ data: { code: 'clinic', name: 'Clinic', name_ar: 'العيادة', price_monthly: '299.00', price_yearly: '2990.00', is_public: true, limits: {}, module_keys: [] } })).id;
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status: 'trialing', trial_ends_at: new Date(Date.now() + 5 * DAY) } });
    await bustStatus(ctx.organizationId);
    token = await loginAs(app);
    const checkout = await request(app).post(`${API}/subscription/checkout`).set(bearer(token)).send({ plan_id: planId, cycle: 'monthly' });
    await payOnPage(checkout.body.data.checkout_url, 'visa-4242');
    expect((await live()).status).toBe('active');
  });
  afterAll(disconnectDb);

  it('reminds 30 days before the card expires, once', async () => {
    const sub = await live();
    await prisma.subscription.update({ where: { id: sub.id }, data: { current_period_end: new Date('2031-04-01T00:00:00Z') } });
    await prisma.savedPaymentMethod.updateMany({ where: { organization_id: ctx.organizationId, status: 'active' }, data: { exp_month: 1, exp_year: 2031 } });
    const at = new Date('2031-01-12T10:05:00Z'); // 20 days before 2031-02-01
    expect((await runBillingTick(at)).reminded).toBe(1);
    expect((await runBillingTick(at)).reminded).toBe(0);
    expect((await runBillingTick(new Date('2031-01-27T10:05:00Z'))).reminded).toBe(1); // the 7-day reminder
    expect(await notices('card_expiring')).toBe(2);
    await prisma.subscription.update({ where: { id: sub.id }, data: { current_period_end: sub.current_period_end } });
  });

  it('renews at the period end: a new paid invoice and the next period', async () => {
    await setCard('visa-4242');
    const end = new Date(Date.now() - HOUR);
    await prisma.subscription.update({ where: { id: (await live()).id }, data: { current_period_end: end } });
    const result = await runBillingTick(new Date());
    expect(result).toMatchObject({ renewed: 1, failed: 0, errors: 0 });
    const sub = await live();
    expect(sub.current_period_start).toEqual(end);
    expect(sub.current_period_end!.getTime()).toBeGreaterThan(Date.now() + 27 * DAY);
    expect(await prisma.platformInvoice.count({ where: { organization_id: ctx.organizationId, status: 'paid' } })).toBe(2);
    expect((await runBillingTick(new Date())).renewed).toBe(0);
  });

  it('takes a failing card through the retries on days 1, 3 and 7, warns the day before and suspends after 14 days', async () => {
    await setCard('visa-4000'); // works on the page, every renewal is declined (insufficient funds)
    const start = Date.now();
    await prisma.subscription.update({ where: { id: (await live()).id }, data: { current_period_end: new Date(start - HOUR) } });
    expect((await runBillingTick(new Date(start))).failed).toBe(1);
    const since = (await live()).past_due_since!;
    expect(await live()).toMatchObject({ status: 'past_due', retry_count: 0, next_retry_at: new Date(since.getTime() + DAY) });
    expect(await org()).toMatchObject({ status: 'past_due', status_cause: 'payment_failed' });
    expect(await notices('payment_failed')).toBe(1);

    const at = (days: number) => new Date(since.getTime() + days * DAY + 60_000);
    expect((await runBillingTick(at(1))).failed).toBe(1);
    expect((await runBillingTick(at(1))).failed).toBe(0); // the next retry is on day 3
    expect((await runBillingTick(at(3))).failed).toBe(1);
    expect((await runBillingTick(at(7))).failed).toBe(1);
    expect((await live()).next_retry_at).toBeNull();
    expect(await notices('retry_failed')).toBe(2);
    expect(await notices('retries_exhausted')).toBe(1);

    expect((await runBillingTick(at(13))).warned).toBe(1);
    expect((await runBillingTick(at(13))).warned).toBe(0);
    expect((await runBillingTick(at(14))).suspended).toBe(1);
    expect((await runBillingTick(at(14))).suspended).toBe(0);
    expect((await live()).status).toBe('unpaid');
    expect(await org()).toMatchObject({ status: 'suspended', status_cause: 'payment_failed' });
    expect(await notices('suspended_unpaid')).toBe(1);
    expect(await prisma.revenueMovement.findFirst({ where: { organization_id: ctx.organizationId, kind: 'churn' } })).not.toBeNull();
  });

  it('lets the Owner of the suspended clinic pay the open invoice and restores it at once', async () => {
    await bustStatus(ctx.organizationId);
    expect((await request(app).post(`${API}/subscription/cancel`).set(bearer(token))).status).toBe(403); // read-only otherwise
    const pay = await request(app).post(`${API}/subscription/pay`).set(bearer(token));
    expect(pay.status).toBe(200);
    const paidAt = Date.now();
    await payOnPage(pay.body.data.checkout_url, 'visa-4242');
    expect(await live()).toMatchObject({ status: 'active', past_due_since: null });
    expect(await org()).toMatchObject({ status: 'active' });
    expect(await prisma.revenueMovement.findFirst({ where: { organization_id: ctx.organizationId, kind: 'reactivation' } })).not.toBeNull();
    // Audit FIN-11 (D17): a fresh period starts on the payment date, and the run never bills the months it was suspended.
    const recovered = await live();
    expect(recovered.current_period_start!.getTime()).toBeGreaterThanOrEqual(paidAt - 60_000);
    expect(recovered.current_period_end!.getTime()).toBeGreaterThan(paidAt + 27 * DAY);
    const invoicesBefore = await prisma.platformInvoice.count({ where: { organization_id: ctx.organizationId } });
    expect((await runBillingTick(new Date())).renewed).toBe(0);
    expect((await runBillingTick(new Date(paidAt + 2 * HOUR))).renewed).toBe(0);
    expect(await prisma.platformInvoice.count({ where: { organization_id: ctx.organizationId } })).toBe(invoicesBefore);
  });

  it('stops retrying after a hard decline', async () => {
    await setCard('visa-4100'); // expires before the renewal
    const start = Date.now();
    await prisma.subscription.update({ where: { id: (await live()).id }, data: { current_period_end: new Date(start - HOUR) } });
    // The sandbox declines this card's renewals as expired whatever today's date.
    expect((await runBillingTick(new Date(start))).failed).toBe(1);
    expect(await live()).toMatchObject({ status: 'past_due', hard_declined: true, next_retry_at: null });
    expect(await notices('hard_declined')).toBe(1);
    // A new card is charged at once and recovers the subscription.
    await setCard('mada-5000');
    expect(await live()).toMatchObject({ status: 'active', hard_declined: false });
  });

  it('ends a cancelled subscription at the period end without charging, and the clinic becomes cancelled', async () => {
    await bustStatus(ctx.organizationId);
    expect((await request(app).post(`${API}/subscription/cancel`).set(bearer(token))).status).toBe(200);
    const sub = await live();
    await prisma.subscription.update({ where: { id: sub.id }, data: { current_period_end: new Date(Date.now() - HOUR) } });
    const paidBefore = await prisma.platformInvoice.count({ where: { organization_id: ctx.organizationId, status: 'paid' } });
    expect((await runBillingTick(new Date())).canceled).toBe(1);
    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: sub.id } })).status).toBe('canceled');
    expect((await org()).status).toBe('cancelled');
    expect(await prisma.platformInvoice.count({ where: { organization_id: ctx.organizationId, status: 'paid' } })).toBe(paidBefore);
    expect(await notices('subscription_ended')).toBe(1);
  });

  it('issues a bank-transfer invoice due in 14 days and makes the clinic past due once it is overdue', async () => {
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status: 'active' } });
    const now = Date.now();
    const sub = await prisma.subscription.create({
      data: { organization_id: ctx.organizationId, plan_id: planId, cycle: 'yearly', method: 'bank_transfer', status: 'active', current_period_start: new Date(now - 365 * DAY), current_period_end: new Date(now - HOUR) },
    });
    expect((await runBillingTick(new Date(now))).invoiced).toBe(1);
    const invoice = await prisma.platformInvoice.findFirstOrThrow({ where: { subscription_id: sub.id, status: 'issued' } });
    expect(invoice.due_date!.getTime()).toBeGreaterThan(now + 13 * DAY);
    expect(String(invoice.total)).toBe('3438.5');
    expect(await notices('bank_invoice_issued')).toBe(1);
    expect((await runBillingTick(new Date(now + 15 * DAY))).overdue).toBe(1);
    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: sub.id } })).status).toBe('past_due');
    expect((await runBillingTick(new Date(now + 15 * DAY))).overdue).toBe(0);
  });

  it('runs once at a time', async () => {
    const held = await tryLock('billing:tick:lock', 5000);
    expect(held).not.toBeNull();
    expect((await runBillingTick(new Date())).skipped_locked).toBe(true);
    await unlock('billing:tick:lock', held!);
  });
});
