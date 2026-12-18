import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { settle } from '../../src/modules/platform-audit/platform-audit.service';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, stepUp, type PlatformSessionInfo } from '../setup/platform';

/**
 * 032 T018 (MVP v1.27 §25 rules B10, B12, B17, B19; contracts/platform-api.md): finance in the console — a yearly
 * bank-transfer subscription with its invoice due, the lists, marking the transfer paid, void refused once shared, a
 * resend, an operator plan change and a partial refund with its credit note; every change audited with its clinic;
 * support and viewers read only.
 */
const DAY = 24 * 60 * 60 * 1000;
let ctx: SeededContext;
let finance: PlatformSessionInfo;
let viewer: PlatformSessionInfo;
let clinicPlan: string;
let proPlan: string;

const as = (session: PlatformSessionInfo) => ({
  get: (path: string) => request(app).get(`${PLATFORM_API}${path}`).set(platformBearer(session.token)),
  post: (path: string, body: object) => request(app).post(`${PLATFORM_API}${path}`).set(platformBearer(session.token)).send(body),
  put: (path: string, body: object) => request(app).put(`${PLATFORM_API}${path}`).set(platformBearer(session.token)).send(body),
});

const sessionFor = async (role: 'platform_finance' | 'platform_viewer') => {
  const session = await platformSignIn(app, await createAdmin({ role }));
  await stepUp(app, session);
  return session;
};

beforeAll(async () => {
  setLimitOverride('platform-signin', 10_000);
  await resetDb();
  ctx = await seedOrgBranchAdmin();
  clinicPlan = (await prisma.plan.create({ data: { code: 'clinic', name: 'Clinic', name_ar: 'العيادة', price_monthly: '299.00', price_yearly: '2990.00', is_public: true, limits: {}, module_keys: [] } })).id;
  proPlan = (await prisma.plan.create({ data: { code: 'enterprise_custom', name: 'Custom', name_ar: 'مخصصة', price_monthly: '999.00', price_yearly: '9990.00', is_public: false, limits: {}, module_keys: [] } })).id;
  await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status: 'trialing', trial_ends_at: new Date(Date.now() + 3 * DAY) } });
  [finance, viewer] = [await sessionFor('platform_finance'), await sessionFor('platform_viewer')];
});
afterAll(async () => {
  setLimitOverride('platform-signin', undefined);
  await disconnectDb();
});

describe('console billing', () => {
  let subscriptionId: string;
  let invoiceId: string;
  let paymentId: string;

  it('sets a yearly bank-transfer subscription: active now, invoice due in 14 days, clinic active on the plan, audited', async () => {
    const res = await as(finance).put(`/tenants/${ctx.organizationId}/subscription`, { plan_id: clinicPlan, cycle: 'yearly', method: 'bank_transfer', reason: 'Signed yearly contract' });
    expect(res.status).toBe(200);
    subscriptionId = res.body.data.subscription_id;
    invoiceId = res.body.data.invoice_id;
    expect(await prisma.subscription.findUniqueOrThrow({ where: { id: subscriptionId } })).toMatchObject({ status: 'active', method: 'bank_transfer', cycle: 'yearly' });
    const invoice = await prisma.platformInvoice.findUniqueOrThrow({ where: { id: invoiceId } });
    expect(invoice.status).toBe('issued');
    expect(invoice.due_date!.getTime() - Date.now()).toBeGreaterThan(13 * DAY);
    expect(String(invoice.total)).toBe('3438.5');
    expect(await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } })).toMatchObject({ status: 'active', plan_id: clinicPlan });
    await settle();
    const entry = await prisma.platformAuditLog.findFirst({ where: { action: 'billing.bank_transfer' }, orderBy: { created_at: 'desc' } });
    expect(entry).toMatchObject({ organization_id: ctx.organizationId, reason: 'Signed yearly contract', outcome: 'success' });
  });

  it('lists subscriptions with the monthly-recurring amount and invoices with their e-invoice status', async () => {
    const subs = await as(viewer).get('/subscriptions?method=bank_transfer');
    expect(subs.status).toBe(200);
    expect(subs.body.data.items).toEqual([expect.objectContaining({ id: subscriptionId, status: 'active', mrr: '249.17', organization: expect.objectContaining({ id: ctx.organizationId }) })]);
    const detail = await as(viewer).get(`/subscriptions/${subscriptionId}`);
    expect(detail.body.data.events.map((e: { kind: string }) => e.kind)).toEqual(expect.arrayContaining(['created', 'activated']));
    const invoices = await as(viewer).get(`/platform-invoices?organization_id=${ctx.organizationId}`);
    expect(invoices.body.data.items[0]).toMatchObject({ id: invoiceId, status: 'issued', einvoice_status: 'reported', total: '3438.50' });
  });

  it('refuses changes to viewers', async () => {
    expect((await as(viewer).post(`/platform-invoices/${invoiceId}/mark-paid`, { reference: 'TRX-1', reason: 'Transfer received' })).status).toBe(403);
  });

  it('marks the transfer paid with its reference', async () => {
    const res = await as(finance).post(`/platform-invoices/${invoiceId}/mark-paid`, { reference: 'SNB-778812', reason: 'Transfer received' });
    expect(res.status).toBe(200);
    paymentId = res.body.data.payment_id;
    expect(await prisma.platformInvoice.findUniqueOrThrow({ where: { id: invoiceId } })).toMatchObject({ status: 'paid' });
    expect(await prisma.platformPayment.findUniqueOrThrow({ where: { id: paymentId } })).toMatchObject({ method: 'bank_transfer', status: 'succeeded', transfer_reference: 'SNB-778812' });
    expect((await as(finance).post(`/platform-invoices/${invoiceId}/mark-paid`, { reference: 'SNB-778812', reason: 'Again' })).status).toBe(409);
  });

  it('refuses to void a shared invoice, resends it to the Owners', async () => {
    expect((await as(finance).post(`/platform-invoices/${invoiceId}/void`, { reason: 'Wrong amount' })).status).toBe(409);
    const resend = await as(finance).post(`/platform-invoices/${invoiceId}/resend`, { reason: 'Owner asked' });
    expect(resend.status).toBe(200);
    expect(resend.body.data.sent).toBe(true);
  });

  it('refunds part of a payment with a credit note, never more than what is left', async () => {
    const res = await as(finance).post(`/platform-payments/${paymentId}/refund`, { amount: '1000.00', reason: 'Goodwill credit' });
    expect(res.status).toBe(200);
    expect(res.body.data.number).toMatch(/^PCN-\d{4}-\d{5}$/);
    expect(await prisma.platformPayment.findUniqueOrThrow({ where: { id: paymentId } })).toMatchObject({ status: 'partially_refunded' });
    expect(String((await prisma.platformPayment.findUniqueOrThrow({ where: { id: paymentId } })).refunded_amount)).toBe('1000');
    expect((await as(finance).post(`/platform-payments/${paymentId}/refund`, { amount: '3000.00', reason: 'Too much' })).status).toBe(400);
    await settle();
    expect(await prisma.platformAuditLog.findFirst({ where: { action: 'billing.refund', outcome: 'success' } })).toMatchObject({ organization_id: ctx.organizationId, target_id: paymentId });
  });

  it('changes the plan now as an operator — a non-public plan allowed — with an expansion movement', async () => {
    const res = await as(finance).post(`/subscriptions/${subscriptionId}/change-plan`, { plan_id: proPlan, cycle: 'yearly', effective: 'now', reason: 'Upsold' });
    expect(res.status).toBe(200);
    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: subscriptionId } })).plan_id).toBe(proPlan);
    expect(await prisma.revenueMovement.findFirst({ where: { subscription_id: subscriptionId, kind: 'expansion' } })).not.toBeNull();
  });

  it('refuses a retry when nothing is owed', async () => {
    expect((await as(finance).post(`/subscriptions/${subscriptionId}/retry`, { reason: 'Try again' })).status).toBe(409);
  });
});

describe('audit C5-18: Set bank transfer under the clinic billing lock', () => {
  it('two simultaneous submits for a clinic without a subscription make one subscription and one first-period invoice', async () => {
    const organization = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Lock Clinic', email: 'lock@clinic.test', phone: '+966500000077', status: 'trialing', trial_ends_at: new Date(Date.now() + 3 * DAY) } });
    const body = { plan_id: clinicPlan, cycle: 'yearly', method: 'bank_transfer', reason: 'Double submit' };
    const [a, b] = await Promise.all([as(finance).put(`/tenants/${organization.id}/subscription`, body), as(finance).put(`/tenants/${organization.id}/subscription`, body)]);
    expect([a.status, b.status].every((s) => s === 200 || s === 409)).toBe(true);
    expect(await prisma.subscription.count({ where: { organization_id: organization.id } })).toBe(1);
    expect(await prisma.platformInvoice.count({ where: { organization_id: organization.id, kind: 'subscription', status: { not: 'void' } } })).toBe(1);
  });
});
