import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, type SeededContext } from '../setup/auth';
import { createAdmin, type TestAdmin } from '../setup/platform';
import { msg } from '../setup/i18n';
import { bustStatus } from '../../src/shared/tenant-status';
import { runAsOrganization } from '../../src/shared/request-context';
import * as lock from '../../src/shared/lock';
import { setPaymentGateway } from '../../src/shared/payments';
import { sandboxGateway } from '../../src/shared/payments/sandbox';
import type { ChargeInput, PaymentGateway, RefundInput } from '../../src/shared/payments/gateway';
import { toHalalas } from '../../src/shared/subscription-math';
import { runBillingTick } from '../../src/modules/platform-billing/platform-billing.run';
import * as service from '../../src/modules/subscription/subscription.service';
import * as operator from '../../src/modules/subscription/subscription.operator';
import * as invoices from '../../src/modules/subscription/subscription.invoices';
import * as state from '../../src/modules/subscription/subscription.state';
import * as repo from '../../src/modules/subscription/subscription.repository';
import * as tenantService from '../../src/modules/platform-tenant/platform-tenant.service';

/**
 * Audit 2026-10-19 (AUD-11, AUD-12, AUD-16, AUD-17, A12-01, A12-02; rules §8.6): money moves once. Every interleaving is
 * forced, not hoped for — the gateway is wrapped so a test runs its own step in the middle of a charge, holds the clinic's
 * billing lock, or loses the gateway's answer after the money moved.
 */
const API = '/api/v1';
const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const line = (amount: number) => ({ description: 'Clinic plan — monthly', description_ar: 'باقة العيادة — شهري', unit_halalas: amount, amount_halalas: amount });

const payOnPage = async (checkoutUrl: string, card: string) => {
  const url = new URL(checkoutUrl);
  expect((await request(app).post(`${url.pathname}${url.search}`).type('form').send({ card })).status).toBe(303);
};

// The sandbox gateway, with a step that runs inside the next charge and an answer that can be lost after the charge.
const charges: ChargeInput[] = [];
const refunds: RefundInput[] = [];
let duringNextCharge: (() => Promise<void>) | null = null;
let loseNextAnswer = false;
const gateway: PaymentGateway = {
  ...sandboxGateway,
  async chargeToken(input) {
    charges.push(input);
    const step = duringNextCharge;
    duringNextCharge = null;
    if (step) await step();
    const answer = await sandboxGateway.chargeToken(input);
    if (loseNextAnswer) {
      loseNextAnswer = false;
      throw new Error('Gateway timed out'); // the card was charged; the answer never arrived
    }
    return answer;
  },
  async refund(input) {
    refunds.push(input);
    return sandboxGateway.refund(input);
  },
};

describe('subscription billing races (audit AUD-11/12/16/17)', () => {
  let ctx: SeededContext;
  let token: string;
  let clinicId: string;
  let proId: string;
  let admin: TestAdmin;
  const as = <T>(fn: () => Promise<T>) => runAsOrganization(ctx.organizationId, fn);
  const live = () => prisma.subscription.findFirstOrThrow({ where: { organization_id: ctx.organizationId, status: { not: 'canceled' } } });
  const clinicLock = () => `billing:org:${ctx.organizationId}:lock`;
  /** Runs `fn` while something else holds the clinic's billing lock (a running charge). */
  const whileBusy = async <T>(fn: () => Promise<T>): Promise<T> => {
    const held = await lock.tryLock(clinicLock(), 60_000);
    expect(held).not.toBeNull();
    try {
      return await fn();
    } finally {
      await lock.unlock(clinicLock(), held!);
    }
  };
  const setCard = async (card: string) => payOnPage((await request(app).post(`${API}/subscription/card`).set(bearer(token))).body.data.checkout_url, card);
  /** Past due on `card` with an open renewal invoice: the period ends, the run's charge is declined. */
  const pastDueOn = async (card: string) => {
    await whileBusy(() => setCard(card)); // saved while busy, so no immediate retry
    await prisma.subscription.update({ where: { id: (await live()).id }, data: { current_period_end: new Date(Date.now() - HOUR) } });
    expect((await runBillingTick(new Date())).failed).toBe(1);
    expect((await live()).status).toBe('past_due');
  };
  const issuedManual = async (amount = 29900) => as(async () => invoices.issue((await invoices.createDraft({ organization_id: ctx.organizationId, subscription_id: null, kind: 'manual', lines: [line(amount)] })).id, ctx.organizationId));

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    clinicId = (await prisma.plan.create({ data: { code: 'clinic', name: 'Clinic', name_ar: 'العيادة', price_monthly: '299.00', price_yearly: '2990.00', is_public: true, sort_order: 1, limits: {}, module_keys: [] } })).id;
    proId = (await prisma.plan.create({ data: { code: 'pro', name: 'Pro', name_ar: 'المتقدمة', price_monthly: '499.00', price_yearly: '4990.00', is_public: true, sort_order: 2, limits: {}, module_keys: [] } })).id;
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status: 'trialing', trial_ends_at: new Date(Date.now() + 5 * DAY) } });
    await bustStatus(ctx.organizationId);
    token = await loginAs(app);
    admin = await createAdmin();
    setPaymentGateway(gateway);
    const checkout = await request(app).post(`${API}/subscription/checkout`).set(bearer(token)).send({ plan_id: clinicId, cycle: 'monthly' });
    await payOnPage(checkout.body.data.checkout_url, 'visa-4242');
    expect((await live()).status).toBe('active');
  });
  afterAll(async () => {
    setPaymentGateway(undefined);
    await disconnectDb();
  });

  it('numbers a draft once when two issuers race: one number, the counter and the chain move once (AUD-12)', async () => {
    const draft = await as(() => invoices.createDraft({ organization_id: ctx.organizationId, subscription_id: null, kind: 'manual', lines: [line(29900)] }));
    const counters = () => prisma.$queryRaw<{ value: number }[]>`SELECT COALESCE(SUM("value"), 0)::int AS "value" FROM "platform_counters" WHERE "name" LIKE 'pinv:%'`;
    const counterBefore = (await counters())[0].value;
    const chainBefore = (await prisma.eInvoiceChain.findUniqueOrThrow({ where: { id: 1 } })).counter;
    const [a, b] = await Promise.all([as(() => invoices.issue(draft.id, ctx.organizationId)), as(() => invoices.issue(draft.id, ctx.organizationId))]);
    expect(a.number).toMatch(/^PINV-/);
    expect(b.number).toBe(a.number);
    expect((await counters())[0].value).toBe(counterBefore + 1);
    const chain = await prisma.eInvoiceChain.findUniqueOrThrow({ where: { id: 1 } });
    expect(chain.counter).toBe(chainBefore + 1n);
    expect(chain.last_hash).toBe((await prisma.platformInvoice.findUniqueOrThrow({ where: { id: draft.id } })).einvoice_hash);
  });

  it('never credits more than the invoice when two credit notes race (AUD-12)', async () => {
    const invoice = await issuedManual();
    const part = Math.round(toHalalas(String(invoice.total)) * 0.6);
    const results = await Promise.allSettled([
      as(() => invoices.creditNote(invoice.id, ctx.organizationId, { total_halalas: part, reason: 'First' })),
      as(() => invoices.creditNote(invoice.id, ctx.organizationId, { total_halalas: part, reason: 'Second' })),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const refused = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(refused.reason).toMatchObject({ status: 400, details: [{ field: 'amount', key: 'errors.credit_exceeds_invoice' }] });
    expect(await prisma.platformCreditNote.count({ where: { invoice_id: invoice.id } })).toBe(1);
  });

  it('does not void an invoice that was paid after it was read (AUD-16)', async () => {
    const invoice = await issuedManual();
    expect(await as(() => repo.markInvoicePaid(invoice.id, invoice.total, new Date()))).toBe(true);
    expect(await as(() => repo.voidIfOpen(invoice.id, 'issued', 'Too late'))).toBe(false);
    expect((await prisma.platformInvoice.findUniqueOrThrow({ where: { id: invoice.id } })).status).toBe('paid');
  });

  it('writes a received transfer once, payment and paid invoice together (AUD-16)', async () => {
    const invoice = await issuedManual();
    const results = await Promise.allSettled([
      operator.markPaid(invoice.id, ctx.organizationId, { reference: 'TRF-1' }, admin.id),
      operator.markPaid(invoice.id, ctx.organizationId, { reference: 'TRF-1' }, admin.id),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await prisma.platformPayment.count({ where: { invoice_id: invoice.id } })).toBe(1);
    expect((await prisma.platformInvoice.findUniqueOrThrow({ where: { id: invoice.id } })).status).toBe('paid');
  });

  it('refuses a second live invoice for the same subscription period, a void one aside (AUD-17)', async () => {
    const sub = await live();
    const start = new Date('2031-01-01T00:00:00Z');
    const make = () =>
      as(() => invoices.createDraft({ organization_id: ctx.organizationId, subscription_id: sub.id, kind: 'subscription', period_start: start, period_end: new Date('2031-02-01T00:00:00Z'), lines: [line(29900)] }));
    const first = await make();
    await expect(make()).rejects.toMatchObject({ code: 'P2002' });
    await as(() => invoices.voidInvoice(first.id, ctx.organizationId, 'Test'));
    const second = await make();
    expect(second.id).not.toBe(first.id);
    await as(() => invoices.voidInvoice(second.id, ctx.organizationId, 'Test'));
  });

  it('charges an interrupted renewal once: the next run finds its invoice and resumes the same payment (AUD-17, A12-02)', async () => {
    const sub = await live();
    const end = new Date(Date.now() - HOUR);
    await prisma.subscription.update({ where: { id: sub.id }, data: { current_period_end: end } });
    const ofPeriod = () => prisma.platformInvoice.findMany({ where: { subscription_id: sub.id, period_start: end }, include: { payments: true } });

    loseNextAnswer = true;
    expect(await runBillingTick(new Date())).toMatchObject({ renewed: 0, errors: 1 });
    // No free period: the period has not moved while its invoice is unpaid.
    expect(await live()).toMatchObject({ status: 'active', current_period_end: end });
    const [interrupted] = await ofPeriod();
    expect(interrupted.payments.map((p) => p.status)).toEqual(['pending']);

    expect((await runBillingTick(new Date())).renewed).toBe(1);
    const period = await ofPeriod();
    expect(period).toHaveLength(1);
    expect(period[0].status).toBe('paid');
    expect(period[0].payments.map((p) => p.status)).toEqual(['succeeded']);
    expect(charges.slice(-2).map((c) => c.idempotencyKey)).toEqual([period[0].payments[0].id, period[0].payments[0].id]);
    expect((await live()).current_period_start).toEqual(end);
  });

  it('refunds an off-session retry that loses to the Owner paying the same invoice (AUD-11)', async () => {
    await pastDueOn('visa-4000'); // works on the page, every renewal is declined
    // A working card saved while another charge runs: no retry at once, but due at the next run.
    await whileBusy(() => setCard('mada-5000'));
    const sub = await live();
    expect(sub).toMatchObject({ status: 'past_due', hard_declined: false });
    expect(sub.next_retry_at!.getTime()).toBeLessThanOrEqual(Date.now());
    const open = (await as(() => repo.findOpenInvoice(sub.id)))!;

    duringNextCharge = async () => {
      const pay = await request(app).post(`${API}/subscription/pay`).set(bearer(token));
      expect(pay.status).toBe(200);
      await payOnPage(pay.body.data.checkout_url, 'visa-4242'); // the Owner's own payment lands first
    };
    expect(await service.retryCharge(sub.id, ctx.organizationId, new Date())).toBe('skipped');
    const payments = await prisma.platformPayment.findMany({ where: { invoice_id: open.id } });
    expect(payments.filter((p) => p.status === 'succeeded')).toHaveLength(1);
    const givenBack = payments.filter((p) => p.status === 'refunded');
    expect(givenBack).toHaveLength(1);
    expect(String(givenBack[0].refunded_amount)).toBe(String(givenBack[0].amount));
    expect(refunds.at(-1)).toMatchObject({ idempotencyKey: `unapplied:${givenBack[0].id}` });
    expect((await prisma.platformInvoice.findUniqueOrThrow({ where: { id: open.id } })).status).toBe('paid');
    expect((await live()).status).toBe('active');
  });

  it('answers 409 to an operator retry while a charge for the clinic runs (AUD-11)', async () => {
    await pastDueOn('visa-4000');
    await whileBusy(async () => {
      await expect(operator.retryNow((await live()).id, ctx.organizationId)).rejects.toMatchObject({ status: 409, messageKey: 'errors.billing_busy' });
    });
  });

  it('tries a card saved during a declined charge at the next run instead of stopping (AUD-16)', async () => {
    await whileBusy(() => setCard('visa-4100')); // declined as expired on every off-session charge
    const sub = await live();
    expect(sub.status).toBe('past_due');
    duringNextCharge = () => setCard('mada-5000'); // the Owner saves a new card while the old one is being charged
    expect(await service.retryCharge(sub.id, ctx.organizationId, new Date())).toBe('failed');
    const after = await live();
    expect(after).toMatchObject({ status: 'past_due', hard_declined: false });
    expect(after.next_retry_at!.getTime()).toBeLessThanOrEqual(Date.now());
    expect((await runBillingTick(new Date())).recovered).toBe(1);
    expect((await live()).status).toBe('active');
  });

  it('charges an upgrade submitted twice once; the second answers 409 billing_busy (AUD-11)', async () => {
    const before = charges.length;
    let second: request.Response | undefined;
    duringNextCharge = async () => {
      second = await request(app).post(`${API}/subscription/change`).set(bearer(token)).send({ plan_id: proId, cycle: 'monthly' });
    };
    const first = await request(app).post(`${API}/subscription/change`).set(bearer(token)).send({ plan_id: proId, cycle: 'monthly' });
    expect(first.status).toBe(200);
    expect(first.body.data.subscription.plan.code).toBe('pro');
    expect(second?.status).toBe(409);
    expect(second?.body.message).toBe(msg('errors.billing_busy'));
    expect(charges.length - before).toBe(1);
    expect(await prisma.platformInvoice.count({ where: { organization_id: ctx.organizationId, kind: 'proration' } })).toBe(1);
  });

  it('records an operator refund once when the first attempt stopped after the gateway refunded (AUD-16)', async () => {
    const payment = await prisma.platformPayment.findFirstOrThrow({ where: { organization_id: ctx.organizationId, status: 'succeeded', method: 'card', invoice: { kind: 'proration' } } });
    const lost = jest.spyOn(invoices, 'creditNote').mockRejectedValueOnce(new Error('Connection lost'));
    await expect(operator.refund(payment.id, ctx.organizationId, { amount: '10.00', reason: 'Goodwill' }, admin.id)).rejects.toThrow('Connection lost');
    lost.mockRestore();
    // Nothing recorded yet: the refund is not half-written.
    expect(String((await prisma.platformPayment.findUniqueOrThrow({ where: { id: payment.id } })).refunded_amount)).toBe('0');
    const done = await operator.refund(payment.id, ctx.organizationId, { amount: '10.00', reason: 'Goodwill' }, admin.id);
    expect(done.refunded).toBe('10.00');
    const keys = refunds.slice(-2).map((r) => r.idempotencyKey);
    expect(keys).toEqual([`refund:${payment.id}:0:1000`, `refund:${payment.id}:0:1000`]); // the repeat replays the same gateway refund
    expect(await prisma.platformCreditNote.count({ where: { payment_id: payment.id } })).toBe(1);
    expect(await prisma.platformPayment.findUniqueOrThrow({ where: { id: payment.id } })).toMatchObject({ status: 'partially_refunded' });
  });

  it('keeps a subscription that was just paid active when a stale decline lands (AUD-16)', async () => {
    const sub = await live();
    await prisma.subscription.update({ where: { id: sub.id }, data: { status: 'past_due', past_due_since: new Date(), retry_count: 0 } });
    const stale = (await as(() => repo.findById(sub.id, ctx.organizationId)))!;
    expect(await as(async () => state.applyPaid((await repo.findById(sub.id, ctx.organizationId))!, { id: 'x' }, new Date(), { kind: 'system' }))).toBe(true);
    const outcome = await as(() => state.applyFailed(stale, new Date(), { kind: 'soft', code: 'insufficient_funds' }));
    expect(outcome.applied).toBe(false);
    expect((await live()).status).toBe('active');
  });

  it('stops a billing run that lost its own lock (AUD-17)', async () => {
    const sub = await live();
    await prisma.subscription.update({ where: { id: sub.id }, data: { current_period_end: new Date(Date.now() - HOUR) } });
    const expired = jest.spyOn(lock, 'extendLock').mockResolvedValueOnce(false);
    try {
      expect(await runBillingTick(new Date())).toMatchObject({ lock_lost: true, renewed: 0, failed: 0, errors: 0 });
    } finally {
      expired.mockRestore();
    }
    expect((await runBillingTick(new Date())).renewed).toBe(1);
  });

  it('never brings back a clinic an operator cancelled; one whose subscription ended comes back when it pays (A12-01)', async () => {
    const id = ctx.organizationId;
    const status = (await prisma.organization.findUniqueOrThrow({ where: { id } })).status;
    expect(await tenantService.moveStatus(id, status, 'cancelled', 'Contract ended', admin.id)).toBe(true);
    for (const to of ['active', 'past_due', 'suspended'] as const) expect(await as(() => state.syncClinic(id, to, 'Billing', new Date()))).toBe(false);
    await bustStatus(id);
    const checkout = await request(app).post(`${API}/subscription/checkout`).set(bearer(token)).send({ plan_id: clinicId, cycle: 'monthly' });
    expect(checkout.status).toBe(409);
    expect(checkout.body.message).toBe(msg('errors.subscription_cancelled_operator'));

    expect(await tenantService.moveStatus(id, 'cancelled', 'active', 'Reinstated', admin.id)).toBe(true);
    expect(await tenantService.moveStatus(id, 'active', 'cancelled', 'Subscription ended', null)).toBe(true);
    expect(await as(() => state.syncClinic(id, 'past_due', 'Billing', new Date()))).toBe(false);
    expect(await as(() => state.syncClinic(id, 'active', 'Subscription paid', new Date()))).toBe(true);
    expect((await prisma.organization.findUniqueOrThrow({ where: { id } })).status).toBe('active');
  });
});
