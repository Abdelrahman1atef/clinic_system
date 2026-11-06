import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, type SeededContext } from '../setup/auth';
import { bustStatus } from '../../src/shared/tenant-status';
import { completeSession, signBody } from '../../src/shared/payments/sandbox';

/**
 * 032 (MVP v1.27 §25 rule B5; contracts/gateway.md): a callback is refused and recorded without a valid signature,
 * recorded once by event id, never trusted for its content (the payment is read back from the gateway) and applied once.
 */
const API = '/api/v1';
const DAY = 24 * 60 * 60 * 1000;
const CALLBACK = `${API}/webhooks/payments/sandbox`;

const deliver = (raw: Buffer, signature: string) => request(app).post(CALLBACK).set('Content-Type', 'application/json').set('X-Signature', signature).send(raw.toString('utf8'));

describe('payment gateway callbacks', () => {
  let ctx: SeededContext;
  let token: string;
  let planId: string;

  /** A checkout whose page choice is made but whose callback is not delivered yet. */
  const pendingCheckout = async (card: string | null) => {
    const res = await request(app).post(`${API}/subscription/checkout`).set(bearer(token)).send({ plan_id: planId, cycle: 'monthly' });
    expect(res.status).toBe(200);
    const sessionId = new URL(res.body.data.checkout_url).pathname.split('/').pop()!;
    const done = await completeSession(sessionId, card);
    return { paymentId: res.body.data.payment_id as string, ...done! };
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    planId = (await prisma.plan.create({ data: { code: 'clinic', name: 'Clinic', name_ar: 'العيادة', price_monthly: '299.00', price_yearly: '2990.00', is_public: true, limits: {}, module_keys: [] } })).id;
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status: 'trialing', trial_ends_at: new Date(Date.now() + 5 * DAY) } });
    await bustStatus(ctx.organizationId);
    token = await loginAs(app);
  });
  afterAll(disconnectDb);

  it('answers 404 for a gateway that is not configured', async () => {
    const raw = Buffer.from('{}');
    expect((await request(app).post(`${API}/webhooks/payments/stripe`).set('Content-Type', 'application/json').set('X-Signature', signBody(raw)).send('{}')).status).toBe(404);
  });

  it('refuses and records a callback with a bad signature, under its own id, without any effect', async () => {
    const { rawBody, paymentId } = await pendingCheckout('visa-4242');
    const res = await deliver(rawBody, `sha256=${'0'.repeat(64)}`);
    expect(res.status).toBe(401);
    const claimedId = JSON.parse(rawBody.toString()).eventId as string;
    const rejected = await prisma.gatewayEvent.findMany({ where: { signature_valid: false } });
    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toMatchObject({ outcome: 'rejected', type: 'payment.succeeded' });
    expect(rejected[0].event_id).not.toBe(claimedId);
    expect((await prisma.platformPayment.findUniqueOrThrow({ where: { id: paymentId } })).status).toBe('pending');
  });

  it('applies a signed success once however often it is delivered (×10, in sequence and at once)', async () => {
    const { rawBody, signature, paymentId } = await pendingCheckout('visa-4242');
    const first = await deliver(rawBody, signature);
    expect(first.status).toBe(200);
    expect(first.body.data.status).toBe('applied');
    const sequential: string[] = [];
    for (let i = 0; i < 4; i += 1) sequential.push((await deliver(rawBody, signature)).body.data.status);
    const parallel = await Promise.all(Array.from({ length: 5 }, () => deliver(rawBody, signature)));
    expect([...sequential, ...parallel.map((r) => r.body.data.status)]).toEqual(Array(9).fill('duplicate'));
    expect((await prisma.platformPayment.findUniqueOrThrow({ where: { id: paymentId } })).status).toBe('succeeded');
    expect(await prisma.platformInvoice.count({ where: { organization_id: ctx.organizationId, status: 'paid' } })).toBe(1);
    expect(await prisma.revenueMovement.count({ where: { organization_id: ctx.organizationId } })).toBe(1);
    expect(await prisma.subscriptionEvent.count({ where: { organization_id: ctx.organizationId, kind: 'activated' } })).toBe(1);
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } })).status).toBe('active');
  });

  it('ignores a stale event: a later failure for a payment already settled changes nothing', async () => {
    const sub = await prisma.subscription.findFirstOrThrow({ where: { organization_id: ctx.organizationId, status: 'active' } });
    const paid = await prisma.platformPayment.findFirstOrThrow({ where: { organization_id: ctx.organizationId, status: 'succeeded' } });
    // A fresh signed event that names the same gateway payment, arriving after it was settled.
    const providerPaymentId = paid.provider_payment_id!;
    const raw = Buffer.from(JSON.stringify({ eventId: 'evt_sbx_stale', type: 'payment.failed', providerPaymentId }));
    const res = await deliver(raw, signBody(raw));
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('ignored');
    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: sub.id } })).status).toBe('active');
  });

  it('refunds a second successful payment of an invoice already paid', async () => {
    // Two tabs: the first checkout's page is chosen after a newer checkout replaced (voided) its invoice.
    await prisma.subscription.updateMany({ where: { organization_id: ctx.organizationId }, data: { status: 'incomplete' } });
    const older = await pendingCheckout('visa-4242');
    const newer = await pendingCheckout('visa-4242');
    expect((await deliver(newer.rawBody, newer.signature)).body.data.status).toBe('applied');
    expect((await deliver(older.rawBody, older.signature)).body.data.status).toBe('applied');
    expect((await prisma.platformPayment.findUniqueOrThrow({ where: { id: older.paymentId } })).status).toBe('refunded');
    expect((await prisma.platformPayment.findUniqueOrThrow({ where: { id: newer.paymentId } })).status).toBe('succeeded');
  });

  it('serves the sandbox page only for a server-signed link', async () => {
    const res = await request(app).post(`${API}/subscription/card`).set(bearer(token));
    const url = new URL(res.body.data.checkout_url);
    expect((await request(app).get(`${url.pathname}?sig=${'a'.repeat(64)}`)).status).toBe(404);
    const page = await request(app).get(`${url.pathname}${url.search}`).set('Accept-Language', 'ar');
    expect(page.status).toBe(200);
    expect(page.text).toContain('dir="rtl"');
    expect(page.headers['content-security-policy']).toContain("default-src 'none'");
    expect(page.text).not.toMatch(/<script/i);
  });

  it('audit FIN-08: a callback interrupted mid-handling (stuck as received for over 10 minutes) is handled again on its redelivery; a fresh one is still a duplicate', async () => {
    await prisma.subscription.updateMany({ where: { organization_id: ctx.organizationId }, data: { status: 'incomplete' } });
    const { rawBody, signature, paymentId } = await pendingCheckout('visa-4242');
    expect((await deliver(rawBody, signature)).body.data.status).toBe('applied');
    const event = await prisma.gatewayEvent.findFirstOrThrow({ where: { provider: 'sandbox' }, orderBy: { received_at: 'desc' } });
    // The process stopped before the event was finished: still received, never processed.
    await prisma.gatewayEvent.update({ where: { id: event.id }, data: { outcome: 'received', processed_at: null, received_at: new Date() } });
    expect((await deliver(rawBody, signature)).body.data.status).toBe('duplicate');
    await prisma.gatewayEvent.update({ where: { id: event.id }, data: { received_at: new Date(Date.now() - 11 * 60 * 1000) } });
    const again = await deliver(rawBody, signature);
    expect(again.status).toBe(200);
    expect(again.body.data.status).not.toBe('duplicate');
    expect((await prisma.gatewayEvent.findUniqueOrThrow({ where: { id: event.id } })).outcome).not.toBe('received');
    expect((await prisma.platformPayment.findUniqueOrThrow({ where: { id: paymentId } })).status).toBe('succeeded');
    expect(await prisma.platformInvoice.count({ where: { organization_id: ctx.organizationId, status: 'paid', paid_by_payment_id: paymentId } })).toBe(1);
  });

  it('audit FIN-09: a success for another amount than the payment is not applied - the payment stays pending and nothing is paid', async () => {
    await prisma.subscription.updateMany({ where: { organization_id: ctx.organizationId }, data: { status: 'incomplete' } });
    const { rawBody, signature, paymentId } = await pendingCheckout('visa-4242');
    const before = await prisma.platformInvoice.count({ where: { organization_id: ctx.organizationId, status: 'paid' } });
    await prisma.platformPayment.update({ where: { id: paymentId }, data: { amount: '1.00' } });
    const res = await deliver(rawBody, signature);
    expect(res.status).toBe(200);
    expect(res.body.data.status).not.toBe('applied');
    expect((await prisma.platformPayment.findUniqueOrThrow({ where: { id: paymentId } })).status).toBe('pending');
    expect(await prisma.platformInvoice.count({ where: { organization_id: ctx.organizationId, status: 'paid' } })).toBe(before);
  });
});
