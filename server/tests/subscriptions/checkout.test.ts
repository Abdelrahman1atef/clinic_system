import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, type SeededContext } from '../setup/auth';
import { bustStatus } from '../../src/shared/tenant-status';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg as msgOf } from '../setup/i18n';

/**
 * 032 (MVP v1.27 §25 rules B3–B6, B13–B14, B18; contracts/clinic-api.md): the Owner subscribes on the sandbox gateway's
 * page, the confirmed callback activates the subscription and the clinic; plan changes, cancellation and a new card.
 */
const API = '/api/v1';
const DAY = 24 * 60 * 60 * 1000;

/** Follows a checkout link to the sandbox page and picks a test card, like the Owner's browser would. */
const payOnPage = async (checkoutUrl: string, card: string) => {
  const url = new URL(checkoutUrl);
  const page = await request(app).get(`${url.pathname}${url.search}`).set('Accept-Language', 'en');
  expect(page.status).toBe(200);
  expect(page.headers['content-type']).toMatch(/text\/html/);
  const back = await request(app).post(`${url.pathname}${url.search}`).type('form').send({ card });
  expect(back.status).toBe(303);
  return { page, location: back.headers.location as string };
};

describe('subscription checkout and changes', () => {
  let ctx: SeededContext;
  let token: string;
  let clinicId: string;
  let proId: string;
  const get = () => request(app).get(`${API}/subscription`).set(bearer(token));
  const post = (path: string, body: object = {}) => request(app).post(`${API}/subscription${path}`).set(bearer(token)).send(body);

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    clinicId = (await prisma.plan.create({ data: { code: 'clinic', name: 'Clinic', name_ar: 'العيادة', price_monthly: '299.00', price_yearly: '2990.00', is_public: true, sort_order: 1, limits: {}, module_keys: [] } })).id;
    proId = (await prisma.plan.create({ data: { code: 'pro', name: 'Pro', name_ar: 'المتقدمة', price_monthly: '499.00', price_yearly: '4990.00', is_public: true, sort_order: 2, limits: { users: 1 }, module_keys: [] } })).id;
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status: 'trialing', trial_ends_at: new Date(Date.now() + 5 * DAY) } });
    await prisma.branch.update({ where: { id: ctx.branchId }, data: { address: 'Olaya St', city: 'Riyadh', country: 'SA' } });
    await bustStatus(ctx.organizationId);
    await startAudit();
    token = await loginAs(app);
  });
  afterAll(disconnectDb);

  it('shows a trialing clinic its plans with VAT and no subscription', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ subscription: null, payment_method: null, gateway: 'sandbox', organization: { status: 'trialing' } });
    expect(res.body.data.organization.trial_days_left).toBeGreaterThanOrEqual(4);
    expect(res.body.data.plans.find((p: { code: string }) => p.code === 'clinic')).toMatchObject({
      monthly: { subtotal: '299.00', vat: '44.85', total: '343.85' },
      yearly: { subtotal: '2990.00', vat: '448.50', total: '3438.50' },
    });
  });

  it('refuses another role (Owner only)', async () => {
    const receptionist = await createUserWithRoles(app, ctx, ['receptionist']);
    expect((await request(app).get(`${API}/subscription`).set(bearer(receptionist.token))).status).toBe(403);
    expect((await request(app).post(`${API}/subscription/checkout`).set(bearer(receptionist.token)).send({ plan_id: clinicId, cycle: 'monthly' })).status).toBe(403);
  });

  it('keeps the trial when the card is declined on the page', async () => {
    const checkout = await post('/checkout', { plan_id: clinicId, cycle: 'monthly' });
    expect(checkout.status).toBe(200);
    const { page, location } = await payOnPage(checkout.body.data.checkout_url, 'mc-0002');
    expect(page.text).not.toMatch(/<input[^>]+(card|number|cvc)/i);
    expect(location).toContain(`payment=${checkout.body.data.payment_id}`);
    expect((await request(app).get(`${API}/subscription/payments/${checkout.body.data.payment_id}`).set(bearer(token))).body.data).toEqual({ status: 'failed', decline_kind: 'soft' });
    const after = (await get()).body.data;
    expect(after.subscription).toMatchObject({ status: 'incomplete' });
    expect(after.organization.status).toBe('trialing');
  });

  it('activates on a confirmed card payment: paid invoice, saved card, clinic active on the plan', async () => {
    const checkout = await post('/checkout', { plan_id: clinicId, cycle: 'monthly' });
    await payOnPage(checkout.body.data.checkout_url, 'visa-4242');
    expect((await request(app).get(`${API}/subscription/payments/${checkout.body.data.payment_id}`).set(bearer(token))).body.data.status).toBe('succeeded');
    const data = (await get()).body.data;
    expect(data.subscription).toMatchObject({ status: 'active', cycle: 'monthly', plan: { code: 'clinic' }, next_amount: { total: '343.85' } });
    expect(data.payment_method).toMatchObject({ brand: 'visa', last4: '4242' });
    expect(JSON.stringify(data)).not.toMatch(/tok_sbx/);
    expect(data.organization.status).toBe('active');
    const paid = data.invoices.filter((i: { status: string }) => i.status === 'paid');
    expect(paid).toHaveLength(1);
    expect(paid[0]).toMatchObject({ total: '343.85', downloadable: true });
    const org = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
    expect(org.plan_id).toBe(clinicId);
    const invoice = await request(app).get(`${API}/subscription/invoices/${paid[0].id}`).set(bearer(token));
    expect(invoice.status).toBe(200);
    expect(invoice.body.data).toMatchObject({ subtotal: '299.00', vat_amount: '44.85', total: '343.85', einvoice: { type: 'simplified', status: 'reported' } });
    expect(invoice.body.data.einvoice.qr).toEqual(expect.any(String));
    // 044 (audit FIN-03): issued through the sandbox provider — the PDF must say it is not a tax invoice.
    expect(invoice.body.data.einvoice.sandbox).toBe(true);
    expect(await waitForAudit({ organization_id: ctx.organizationId, entity_type: 'subscription', description: 'checkout', user_id: ctx.userId })).toBeTruthy();
  });

  it('refuses a second checkout while active', async () => {
    const res = await post('/checkout', { plan_id: clinicId, cycle: 'monthly' });
    expect(res.status).toBe(409);
  });

  it('upgrades now with a prorated paid invoice, warning nothing; downgrades are scheduled and can be unscheduled', async () => {
    const preview = await post('/preview-change', { plan_id: proId, cycle: 'monthly' });
    expect(preview.body.data).toMatchObject({ kind: 'upgrade', effective: 'now' });
    expect(Number(preview.body.data.amount_due.total)).toBeGreaterThan(0);
    const changed = await post('/change', { plan_id: proId, cycle: 'monthly' });
    expect(changed.status).toBe(200);
    expect(changed.body.data.subscription.plan.code).toBe('pro');
    expect(changed.body.data.invoices.filter((i: { status: string }) => i.status === 'paid')).toHaveLength(2);

    const down = await post('/preview-change', { plan_id: clinicId, cycle: 'yearly' });
    expect(down.body.data).toMatchObject({ kind: 'cycle', effective: 'renewal', amount_due: null });
    const scheduled = await post('/change', { plan_id: clinicId, cycle: 'monthly' });
    expect(scheduled.body.data.subscription.scheduled_change).toMatchObject({ plan: { code: 'clinic' } });
    expect(scheduled.body.data.subscription.plan.code).toBe('pro');
    const cleared = await request(app).delete(`${API}/subscription/scheduled-change`).set(bearer(token));
    expect(cleared.body.data.subscription.scheduled_change).toBeNull();
  });

  it('cancels at the period end and resumes', async () => {
    expect((await post('/cancel')).body.data.subscription.cancel_at_period_end).toBe(true);
    expect((await post('/resume')).body.data.subscription.cancel_at_period_end).toBe(false);
  });

  it('replaces the saved card through a card set-up page', async () => {
    const res = await post('/card');
    expect(res.status).toBe(200);
    await payOnPage(res.body.data.checkout_url, 'mada-5000');
    expect((await get()).body.data.payment_method).toMatchObject({ brand: 'mada', last4: '5000' });
  });

  it('answers 404 for a payment or invoice that is not this clinic\'s', async () => {
    const other = '00000000-0000-4000-8000-0000000000ff';
    expect((await request(app).get(`${API}/subscription/payments/${other}`).set(bearer(token))).status).toBe(404);
    expect((await request(app).get(`${API}/subscription/invoices/${other}`).set(bearer(token))).status).toBe(404);
  });

  it('holds back a standard (VAT-registered buyer) invoice until it is cleared', async () => {
    const { setSandboxFailure } = await import('../../src/shared/einvoicing/sandbox');
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { tax_id: '310123456700003' } });
    setSandboxFailure('unavailable');
    try {
      const card = await post('/card');
      await payOnPage(card.body.data.checkout_url, 'visa-4242');
      await prisma.subscription.updateMany({ where: { organization_id: ctx.organizationId, status: 'active' }, data: { plan_id: clinicId } });
      expect((await post('/change', { plan_id: proId, cycle: 'monthly' })).status).toBe(200);
      const pending = (await get()).body.data.invoices.find((i: { einvoice_status: string }) => i.einvoice_status === 'pending');
      expect(pending).toMatchObject({ downloadable: false });
      const res = await request(app).get(`${API}/subscription/invoices/${pending.id}`).set(bearer(token));
      expect(res.status).toBe(409);
    } finally {
      setSandboxFailure('none');
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { tax_id: null } });
    }
  });

  it('refuses a checkout while an operator suspended the clinic', async () => {
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status: 'suspended', status_cause: 'operator' } });
    await bustStatus(ctx.organizationId);
    try {
      const res = await post('/checkout', { plan_id: clinicId, cycle: 'monthly' });
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(msgOf('errors.subscription_suspended_operator'));
    } finally {
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status: 'active', status_cause: 'operator' } });
      await bustStatus(ctx.organizationId);
    }
  });

  it('answers 402 and changes nothing when the upgrade charge is declined', async () => {
    await prisma.subscription.updateMany({ where: { organization_id: ctx.organizationId, status: 'active' }, data: { plan_id: clinicId } });
    const card = await post('/card');
    await payOnPage(card.body.data.checkout_url, 'visa-4000'); // saves fine, every later charge is declined
    const res = await post('/change', { plan_id: proId, cycle: 'monthly' });
    expect(res.status).toBe(402);
    expect((await get()).body.data.subscription.plan.code).toBe('clinic');
  });
});
