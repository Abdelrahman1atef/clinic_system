import crypto from 'crypto';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, type SeededContext } from '../setup/auth';
import { msg } from '../setup/i18n';
import { bustStatus } from '../../src/shared/tenant-status';
import { runAsOrganization } from '../../src/shared/request-context';
import { setPaymentGateway } from '../../src/shared/payments';
import { completeSession, sandboxGateway, signBody } from '../../src/shared/payments/sandbox';
import type { ChargeInput, ChargeResult, PaymentGateway, RefundInput } from '../../src/shared/payments/gateway';
import { runBillingTick } from '../../src/modules/platform-billing/platform-billing.run';
import * as service from '../../src/modules/subscription/subscription.service';
import * as invoices from '../../src/modules/subscription/subscription.invoices';
import * as state from '../../src/modules/subscription/subscription.state';
import * as repo from '../../src/modules/subscription/subscription.repository';

/**
 * 044 (MVP v1.42 §25 rules B5, B10, B13; audit 2026-10-25 FIN-01, FIN-02): a card is never charged twice. A payment the
 * gateway confirmed is applied to its invoice — by a redelivered callback, the next charge attempt, *Pay now*, a new
 * checkout or the billing run — and never charged again; one its invoice did not need is given back once. An upgrade
 * whose charge got no answer is resumed under the same idempotency key, and a late success applies the upgrade it paid for.
 */
const API = '/api/v1';
const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const CALLBACK = `${API}/webhooks/payments/sandbox`;

const deliver = (raw: Buffer, signature = signBody(raw)) =>
  request(app).post(CALLBACK).set('Content-Type', 'application/json').set('X-Signature', signature).send(raw.toString('utf8'));

const payOnPage = async (checkoutUrl: string, card: string) => {
  const url = new URL(checkoutUrl);
  expect((await request(app).post(`${url.pathname}${url.search}`).type('form').send({ card })).status).toBe(303);
};

// The sandbox gateway, with an answer that can be lost after the charge (the card was charged, the answer never arrived).
const charges: ChargeInput[] = [];
const answers: ChargeResult[] = [];
const refunds: RefundInput[] = [];
let loseNextAnswer = false;
const gateway: PaymentGateway = {
  ...sandboxGateway,
  async chargeToken(input) {
    charges.push(input);
    const answer = await sandboxGateway.chargeToken(input);
    answers.push(answer);
    if (loseNextAnswer) {
      loseNextAnswer = false;
      throw new Error('Gateway timed out');
    }
    return answer;
  },
  async refund(input) {
    refunds.push(input);
    return sandboxGateway.refund(input);
  },
};

describe('a card is never charged twice (audit FIN-01, FIN-02)', () => {
  let ctx: SeededContext;
  let token: string;
  let clinicId: string;
  let proId: string;
  let maxId: string;
  const as = <T>(fn: () => Promise<T>) => runAsOrganization(ctx.organizationId, fn);
  const live = () => prisma.subscription.findFirstOrThrow({ where: { organization_id: ctx.organizationId, status: { not: 'canceled' } }, include: { plan: true } });

/**
 * The plan a plan subscription always has. Every fixture in this file creates a plan subscription, and the table's CHECK
 * keeps `kind = 'plan'` and `plan_id IS NOT NULL` in step - so this throws rather than `!`: a fixture that ever stops
 * creating one fails here, naming itself, instead of reading `undefined.code` inside an expectation.
 */
const planOf = (sub: Awaited<ReturnType<typeof live>>) => {
  if (!sub.plan) throw new Error('fixture is not a plan subscription');
  return sub.plan;
};
  const post = (path: string, body: object = {}) => request(app).post(`${API}/subscription${path}`).set(bearer(token)).send(body);
  const setCard = async (card: string) => payOnPage((await post('/card')).body.data.checkout_url, card);

  /** A checkout whose page choice is made; its callback is returned, not delivered. */
  const pendingCheckout = async (card: string) => {
    const res = await post('/checkout', { plan_id: clinicId, cycle: 'monthly' });
    expect(res.status).toBe(200);
    const sessionId = new URL(res.body.data.checkout_url).pathname.split('/').pop()!;
    return { paymentId: res.body.data.payment_id as string, ...(await completeSession(sessionId, card))! };
  };
  /** A callback whose handling stops after the payment was recorded — the invoice is never issued. */
  const stoppedCheckout = async () => {
    const pending = await pendingCheckout('visa-4242');
    const lost = jest.spyOn(invoices, 'issue').mockRejectedValueOnce(new Error('Connection lost'));
    expect((await deliver(pending.rawBody, pending.signature)).status).toBe(500);
    lost.mockRestore();
    const payment = await prisma.platformPayment.findUniqueOrThrow({ where: { id: pending.paymentId }, include: { invoice: true } });
    expect(payment.status).toBe('succeeded');
    expect(payment.invoice.status).toBe('draft');
    expect((await live()).status).toBe('incomplete');
    return pending;
  };
  const subscribe = async () => {
    const checkout = await post('/checkout', { plan_id: clinicId, cycle: 'monthly' });
    await payOnPage(checkout.body.data.checkout_url, 'visa-4242');
    expect((await live()).status).toBe('active');
  };
  /** Past due with an open renewal invoice: a card that works on the page, but every renewal is declined. */
  const pastDue = async () => {
    await subscribe();
    await setCard('visa-4000');
    await prisma.subscription.update({ where: { id: (await live()).id }, data: { current_period_end: new Date(Date.now() - HOUR) } });
    expect((await runBillingTick(new Date())).failed).toBe(1);
    const sub = await live();
    expect(sub.status).toBe('past_due');
    return { sub, open: (await as(() => repo.findOpenInvoice(sub.id)))! };
  };
  /** A charge the gateway confirmed whose invoice was never updated (a stop between the two, or a callback given up on). */
  const receivedFor = (invoice: { id: string; total: unknown }, at = new Date(Date.now() - HOUR)) =>
    prisma.platformPayment.create({
      data: {
        organization_id: ctx.organizationId, invoice_id: invoice.id, amount: String(invoice.total), method: 'card', status: 'succeeded', provider: 'sandbox',
        provider_payment_id: `pay_sbx_${crypto.randomUUID()}`, received_at: at,
      },
    });
  const prorations = () => prisma.platformInvoice.findMany({ where: { organization_id: ctx.organizationId, kind: 'proration' }, include: { payments: true }, orderBy: { created_at: 'asc' } });

  beforeAll(() => setPaymentGateway(gateway));
  beforeEach(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    clinicId = (await prisma.plan.create({ data: { code: 'clinic', name: 'Clinic', name_ar: 'العيادة', price_monthly: '299.00', price_yearly: '2990.00', is_public: true, sort_order: 1, limits: {}, module_keys: [] } })).id;
    proId = (await prisma.plan.create({ data: { code: 'pro', name: 'Pro', name_ar: 'المتقدمة', price_monthly: '499.00', price_yearly: '4990.00', is_public: true, sort_order: 2, limits: {}, module_keys: [] } })).id;
    maxId = (await prisma.plan.create({ data: { code: 'max', name: 'Max', name_ar: 'القصوى', price_monthly: '799.00', price_yearly: '7990.00', is_public: true, sort_order: 3, limits: {}, module_keys: [] } })).id;
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status: 'trialing', trial_ends_at: new Date(Date.now() + 5 * DAY) } });
    await bustStatus(ctx.organizationId);
    token = await loginAs(app);
    loseNextAnswer = false;
  });
  afterAll(async () => {
    setPaymentGateway(undefined);
    await disconnectDb();
  });

  describe('a payment the gateway confirmed is applied, never charged again (FIN-01)', () => {
    it('finishes a callback that stopped after the payment was recorded when the gateway delivers it again', async () => {
      const pending = await stoppedCheckout();
      const again = await deliver(pending.rawBody, pending.signature);
      expect(again.status).toBe(200);
      expect(again.body.data.status).toBe('applied');
      const invoice = await prisma.platformInvoice.findFirstOrThrow({ where: { payments: { some: { id: pending.paymentId } } } });
      expect(invoice).toMatchObject({ status: 'paid', paid_by_payment_id: pending.paymentId });
      expect((await live()).status).toBe('active');
      expect(refunds).toHaveLength(0);
    });

    it('applies it when the Owner subscribes again instead of refusing the new checkout', async () => {
      const pending = await stoppedCheckout();
      const res = await post('/checkout', { plan_id: clinicId, cycle: 'monthly' });
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(msg('errors.payment_already_received'));
      expect((await live()).status).toBe('active');
      expect(await prisma.platformInvoice.findFirstOrThrow({ where: { payments: { some: { id: pending.paymentId } } } })).toMatchObject({ status: 'paid', paid_by_payment_id: pending.paymentId });
      expect(await prisma.platformPayment.count({ where: { organization_id: ctx.organizationId, status: 'pending' } })).toBe(0);
    });

    it('a retry applies a payment already received for the open invoice instead of charging the card', async () => {
      const { sub, open } = await pastDue();
      const received = await receivedFor(open, new Date());
      const before = charges.length;
      expect(await service.retryCharge(sub.id, ctx.organizationId, new Date())).toBe('recovered');
      expect(charges.length).toBe(before);
      expect(await prisma.platformInvoice.findUniqueOrThrow({ where: { id: open.id } })).toMatchObject({ status: 'paid', paid_by_payment_id: received.id });
      expect((await live()).status).toBe('active');
    });

    it('*Pay now* applies a payment already received instead of opening another checkout', async () => {
      const { open } = await pastDue();
      const received = await receivedFor(open);
      const res = await post('/pay');
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(msg('errors.payment_already_received'));
      expect(await prisma.platformInvoice.findUniqueOrThrow({ where: { id: open.id } })).toMatchObject({ status: 'paid', paid_by_payment_id: received.id });
      expect((await live()).status).toBe('active');
      expect(await prisma.platformPayment.count({ where: { invoice_id: open.id, status: 'pending' } })).toBe(0);
    });

    it('the billing run finishes a checkout whose callback the gateway gave up on', async () => {
      const pending = await stoppedCheckout();
      const result = await runBillingTick(new Date(Date.now() + HOUR));
      expect(result.reconciled).toBe(1);
      expect((await live()).status).toBe('active');
      expect(await prisma.platformInvoice.findFirstOrThrow({ where: { payments: { some: { id: pending.paymentId } } } })).toMatchObject({ status: 'paid', paid_by_payment_id: pending.paymentId });
    });

    it('the billing run applies a payment received for a past-due invoice before retrying the card', async () => {
      const { sub, open } = await pastDue();
      const received = await receivedFor(open);
      await prisma.subscription.update({ where: { id: sub.id }, data: { next_retry_at: new Date(Date.now() - 60_000) } });
      const before = charges.length;
      const result = await runBillingTick(new Date());
      expect(result).toMatchObject({ reconciled: 1, failed: 0 });
      expect(charges.length).toBe(before);
      expect(await prisma.platformInvoice.findUniqueOrThrow({ where: { id: open.id } })).toMatchObject({ status: 'paid', paid_by_payment_id: received.id });
      expect((await live()).status).toBe('active');
    });

    it('the billing run gives back, once, a payment its invoice did not need', async () => {
      await subscribe();
      const paid = await prisma.platformInvoice.findFirstOrThrow({ where: { organization_id: ctx.organizationId, status: 'paid' } });
      const duplicate = await receivedFor(paid);
      expect((await runBillingTick(new Date())).refunded).toBe(1);
      expect(refunds.at(-1)).toMatchObject({ idempotencyKey: `unapplied:${duplicate.id}`, providerPaymentId: duplicate.provider_payment_id });
      expect(await prisma.platformPayment.findUniqueOrThrow({ where: { id: duplicate.id } })).toMatchObject({ status: 'refunded' });
      const count = refunds.length;
      expect((await runBillingTick(new Date())).refunded).toBe(0);
      expect(refunds.length).toBe(count);
      expect(await prisma.platformInvoice.findUniqueOrThrow({ where: { id: paid.id } })).toMatchObject({ status: 'paid' });
      expect((await live()).status).toBe('active');
    });
  });

  describe('an upgrade charge is resumed, never repeated (FIN-02)', () => {
    it('says the outcome is not known yet, and the next click resumes the same charge', async () => {
      await subscribe();
      loseNextAnswer = true;
      const first = await post('/change', { plan_id: proId, cycle: 'monthly' });
      expect(first.status).toBe(409);
      expect(first.body.message).toBe(msg('errors.payment_outcome_unknown'));
      expect(planOf(await live()).code).toBe('clinic');
      const [attempt] = await prorations();
      expect(attempt.status).toBe('draft');
      expect(attempt.payments.map((p) => p.status)).toEqual(['pending']);

      const second = await post('/change', { plan_id: proId, cycle: 'monthly' });
      expect(second.status).toBe(200);
      expect(second.body.data.subscription.plan.code).toBe('pro');
      expect(charges.slice(-2).map((c) => c.idempotencyKey)).toEqual([attempt.payments[0].id, attempt.payments[0].id]);
      const after = await prorations();
      expect(after).toHaveLength(1);
      expect(after[0]).toMatchObject({ status: 'paid', paid_by_payment_id: attempt.payments[0].id });
      expect(after[0].payments.map((p) => p.status)).toEqual(['succeeded']);
      expect(await prisma.subscriptionEvent.count({ where: { organization_id: ctx.organizationId, kind: 'upgraded' } })).toBe(1);
    });

    it('a late success from the gateway applies the upgrade it paid for', async () => {
      await subscribe();
      loseNextAnswer = true;
      expect((await post('/change', { plan_id: proId, cycle: 'monthly' })).status).toBe(409);
      const raw = Buffer.from(JSON.stringify({ eventId: `evt_sbx_${crypto.randomUUID()}`, type: 'payment.succeeded', providerPaymentId: answers.at(-1)!.providerPaymentId }));
      const res = await deliver(raw);
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('applied');
      expect(planOf(await live()).code).toBe('pro');
      const [invoice] = await prorations();
      expect(invoice.status).toBe('paid');
      expect(await prisma.subscriptionEvent.count({ where: { organization_id: ctx.organizationId, kind: 'upgraded' } })).toBe(1);
    });

    it('the billing run resumes an upgrade left without an answer', async () => {
      await subscribe();
      loseNextAnswer = true;
      expect((await post('/change', { plan_id: proId, cycle: 'monthly' })).status).toBe(409);
      const [attempt] = await prorations();
      const result = await runBillingTick(new Date(Date.now() + HOUR));
      expect(result.upgrades_resumed).toBe(1);
      expect(planOf(await live()).code).toBe('pro');
      expect(charges.at(-1)!.idempotencyKey).toBe(attempt.payments[0].id);
      expect((await prorations())[0].status).toBe('paid');
    });

    it('settles a pending upgrade first when another plan is asked for', async () => {
      await subscribe();
      loseNextAnswer = true;
      expect((await post('/change', { plan_id: proId, cycle: 'monthly' })).status).toBe(409);
      const [attempt] = await prorations();
      const res = await post('/change', { plan_id: maxId, cycle: 'monthly' });
      expect(res.status).toBe(200);
      expect(res.body.data.subscription.plan.code).toBe('max');
      const all = await prorations();
      expect(all.map((i) => i.status)).toEqual(['paid', 'paid']);
      expect(charges.slice(-3).map((c) => c.idempotencyKey)).toEqual([attempt.payments[0].id, attempt.payments[0].id, all[1].payments[0].id]);
      expect(await prisma.subscriptionEvent.count({ where: { organization_id: ctx.organizationId, kind: 'upgraded' } })).toBe(2);
    });

    it('applies an upgrade once when two writers race (compare-and-set)', async () => {
      await subscribe();
      const sub = (await as(() => repo.findLive(ctx.organizationId)))!; // both writers hold this same copy
      const pro = (await repo.findPlan(proId))!;
      const results = await Promise.all([
        as(() => state.applyUpgrade(sub, pro, null, new Date(), { kind: 'system' })),
        as(() => state.applyUpgrade(sub, pro, null, new Date(), { kind: 'system' })),
      ]);
      expect(results.filter(Boolean)).toHaveLength(1);
      expect(await prisma.subscriptionEvent.count({ where: { subscription_id: sub.id, kind: 'upgraded' } })).toBe(1);
      expect(await prisma.revenueMovement.count({ where: { subscription_id: sub.id, kind: 'expansion' } })).toBe(1);
      expect(planOf(await live()).code).toBe('pro');
    });
  });

  // 044 review follow-ups: an independent read of the change found these paths — each test failed before its fix.
  describe('edge paths of applying a payment (review of FIN-01/02)', () => {
    const lateSuccess = (providerPaymentId: string) =>
      deliver(Buffer.from(JSON.stringify({ eventId: `evt_sbx_${crypto.randomUUID()}`, type: 'payment.succeeded', providerPaymentId })));

    it('never gives back the payment that paid an invoice an older release marked paid without naming it', async () => {
      await subscribe();
      const paid = await prisma.platformInvoice.findFirstOrThrow({ where: { organization_id: ctx.organizationId, status: 'paid' } });
      const payer = paid.paid_by_payment_id!;
      await prisma.platformInvoice.update({ where: { id: paid.id }, data: { paid_by_payment_id: null } });
      const before = refunds.length;
      await runBillingTick(new Date(Date.now() + HOUR));
      expect(refunds.length).toBe(before);
      expect(await prisma.platformPayment.findUniqueOrThrow({ where: { id: payer } })).toMatchObject({ status: 'succeeded' });
      expect(await prisma.platformInvoice.findUniqueOrThrow({ where: { id: paid.id } })).toMatchObject({ paid_by_payment_id: payer });
    });

    it('leaves two possible payers of such an invoice to finance instead of refunding either', async () => {
      await subscribe();
      const paid = await prisma.platformInvoice.findFirstOrThrow({ where: { organization_id: ctx.organizationId, status: 'paid' } });
      const second = await receivedFor(paid);
      await prisma.platformInvoice.update({ where: { id: paid.id }, data: { paid_by_payment_id: null } });
      const before = refunds.length;
      await runBillingTick(new Date(Date.now() + HOUR));
      expect(refunds.length).toBe(before);
      expect(await prisma.platformPayment.findUniqueOrThrow({ where: { id: second.id } })).toMatchObject({ status: 'succeeded' });
      expect(await prisma.platformPayment.findUniqueOrThrow({ where: { id: paid.paid_by_payment_id! } })).toMatchObject({ status: 'succeeded' });
    });

    it('starts the subscription on the plan the earlier payment paid for, not the one the new checkout asks for', async () => {
      await stoppedCheckout(); // Clinic, monthly
      const res = await post('/checkout', { plan_id: proId, cycle: 'yearly' });
      expect(res.status).toBe(409);
      expect(await live()).toMatchObject({ status: 'active', cycle: 'monthly', plan: { code: 'clinic' } });
    });

    it('a late redelivery of an applied upgrade never undoes a later plan change', async () => {
      await subscribe();
      expect((await post('/change', { plan_id: proId, cycle: 'monthly' })).status).toBe(200);
      const toPro = answers.at(-1)!.providerPaymentId!;
      expect((await post('/change', { plan_id: maxId, cycle: 'monthly' })).status).toBe(200);
      const res = await lateSuccess(toPro);
      expect(res.status).toBe(200);
      expect(planOf(await live()).code).toBe('max');
      expect(await prisma.subscriptionEvent.count({ where: { organization_id: ctx.organizationId, kind: 'upgraded' } })).toBe(2);
    });

    it('an old payment never brings back a subscription past due on a newer invoice, even one voided since', async () => {
      const { sub, open } = await pastDue();
      const checkoutPayment = await prisma.platformPayment.findFirstOrThrow({
        where: { organization_id: ctx.organizationId, status: 'succeeded', invoice: { kind: 'subscription', status: 'paid' } },
      });
      // Voided by finance (directly: the sandbox reports a simplified invoice at once, after which the console refuses a void).
      await prisma.platformInvoice.update({ where: { id: open.id }, data: { status: 'void', void_reason: 'Finance check' } });
      expect((await lateSuccess(checkoutPayment.provider_payment_id!)).status).toBe(200);
      expect((await prisma.subscription.findUniqueOrThrow({ where: { id: sub.id } })).status).toBe('past_due');
    });

    it('never resumes an upgrade charge with a card saved after it', async () => {
      await subscribe();
      loseNextAnswer = true;
      expect((await post('/change', { plan_id: proId, cycle: 'monthly' })).status).toBe(409);
      const [attempt] = await prorations();
      const key = attempt.payments[0].id;
      await setCard('mada-5000');
      expect((await post('/change', { plan_id: proId, cycle: 'monthly' })).status).toBe(200);
      expect(charges.filter((c) => c.idempotencyKey === key)).toHaveLength(1);
      expect(planOf(await live()).code).toBe('pro');
    });

    it('the run moves a subscription whose invoice was paid but never followed through', async () => {
      const { sub, open } = await pastDue();
      const received = await receivedFor(open, new Date());
      await prisma.platformInvoice.update({ where: { id: open.id }, data: { status: 'paid', amount_paid: open.total, paid_at: new Date(), paid_by_payment_id: received.id } });
      const result = await runBillingTick(new Date(Date.now() + HOUR));
      expect(result.finished).toBe(1);
      expect((await prisma.subscription.findUniqueOrThrow({ where: { id: sub.id } })).status).toBe('active');
    });

    it('the run applies an upgrade whose invoice was paid but whose plan never changed', async () => {
      await subscribe();
      const stopped = jest.spyOn(state, 'applyUpgrade').mockRejectedValueOnce(new Error('Connection lost'));
      expect((await post('/change', { plan_id: proId, cycle: 'monthly' })).status).toBe(500);
      stopped.mockRestore();
      const [invoice] = await prorations();
      expect(invoice.status).toBe('paid');
      expect(planOf(await live()).code).toBe('clinic');
      const result = await runBillingTick(new Date(Date.now() + HOUR));
      expect(result.finished).toBe(1);
      expect(planOf(await live()).code).toBe('pro');
      expect(await prisma.subscriptionEvent.count({ where: { organization_id: ctx.organizationId, kind: 'upgraded' } })).toBe(1);
    });
  });
});
