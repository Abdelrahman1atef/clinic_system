import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { runAsOrganization } from '../../src/shared/request-context';
import { seal as sealSecret } from '../../src/shared/secret-box';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, stepUp, type PlatformSessionInfo } from '../setup/platform';
import * as state from '../../src/modules/subscription/subscription.state';
import * as repo from '../../src/modules/subscription/subscription.repository';
import * as invoices from '../../src/modules/subscription/subscription.invoices';
import * as service from '../../src/modules/subscription/subscription.service';

/**
 * The charge spy has to sit on the method the renewal actually calls: `paymentGateway().chargeToken` (`subscription.service.ts`, `chargeOpenInvoice`). A spy on
 * a name the gateway does not have - or on a fixture with no saved card, which takes the synthetic `no_card` branch - is true with the fix and true without
 * it. So this file mocks `chargeToken` and gives the subscription a card, and the assertion below is worth making.
 */
const mockChargeToken = jest.fn();
jest.mock('../../src/shared/payments', () => {
  const actual = jest.requireActual('../../src/shared/payments');
  return { ...actual, paymentGateway: () => ({ ...actual.paymentGateway(), chargeToken: mockChargeToken }) };
});

/**
 * 079 WP-07 (#1218): an operator's cancellation ends the clinic's subscription.
 *
 * Before this, `POST /platform/tenants/:id/cancel` moved the clinic to `cancelled` and left the subscription `active`, so the billing run would have issued the
 * next period and charged the card of a clinic the platform had just cancelled. The case is the assertion that would have caught it: cancel at the platform,
 * run `renew()` past the period end, and there is no invoice and no charge attempt.
 *
 * The route is exercised through supertest rather than by calling `changeStatus` directly, because the ordering that matters lives in that function - the
 * subscription ends before the clinic moves - and a case that started below it would not see a route that skipped it.
 */
describe('an operator cancels a clinic (#1218)', () => {
  let ctx: SeededContext;
  let planId: string;
  let subscriptionId: string;
  let owner: PlatformSessionInfo;
  const PERIOD_END = new Date('2026-12-01T10:00:00Z');
  const as = <T>(fn: () => Promise<T>) => runAsOrganization(ctx.organizationId, fn);
  const cancel = (reason = 'The clinic asked to leave') =>
    request(app).post(`${PLATFORM_API}/tenants/${ctx.organizationId}/cancel`).set(platformBearer(owner.token)).send({ reason });

  beforeAll(async () => {
    setLimitOverride('platform-signin', 10_000);
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    owner = await platformSignIn(app, await createAdmin({ role: 'platform_owner' }));
    await stepUp(app, owner);
    planId = (await prisma.plan.create({ data: {
      code: 'clinic', name: 'Clinic', name_ar: 'العيادة', price_monthly: '299.00', price_yearly: '2990.00',
      is_public: true, limits: {}, module_keys: [],
    } })).id;
    // A saved card, sealed the way the product seals one, so a renewal of this subscription would reach the gateway rather than the `no_card` branch.
    const card = await prisma.savedPaymentMethod.create({ data: {
      organization_id: ctx.organizationId, provider: 'sandbox', brand: 'visa', last4: '4242', exp_month: 12, exp_year: 2030,
      token_sealed: JSON.stringify(sealSecret('tok_t070_operator_cancel', `organization:${ctx.organizationId}:payment-token`)),
    } });
    const sub = await as(() => repo.create({
      organization_id: ctx.organizationId, plan_id: planId, cycle: 'monthly', method: 'card', status: 'incomplete', payment_method_id: card.id,
    }));
    subscriptionId = sub.id;
    const invoice = await as(() => invoices.createDraft({ organization_id: ctx.organizationId, subscription_id: null, kind: 'manual',
      lines: [{ description: 'First period', description_ar: 'الفترة الأولى', unit_halalas: 29900, amount_halalas: 29900 }] }));
    // Active, with a period that runs to PERIOD_END - the period the clinic paid for and the one the run would extend.
    await as(async () => state.applyPaid(await as(async () => (await repo.findLive(ctx.organizationId))!), invoice, new Date('2026-11-01T10:00:00Z'), { kind: 'owner', id: ctx.userId }));
  });
  afterAll(disconnectDb);
  beforeEach(() => mockChargeToken.mockClear());

  it('ends the subscription, so the billing run leaves a cancelled clinic alone', async () => {
    expect((await cancel()).status).toBe(200);

    expect(await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } })).toMatchObject({ status: 'cancelled' });
    expect(await as(async () => repo.findById(subscriptionId, ctx.organizationId))).toMatchObject({ status: 'canceled' });

    // The prepaid remainder is recorded on the cancellation, not computed: the period the clinic paid through and its plan.
    const event = await prisma.subscriptionEvent.findFirstOrThrow({ where: { subscription_id: subscriptionId, kind: 'canceled' } });
    expect(event.data).toMatchObject({ cancel_reason: 'The clinic asked to leave', paid_through: '2026-12-01T10:00:00.000Z', plan_id: planId });

    // The billing run, at the period end it would have extended: nothing to do, because the subscription is not active any more - and nothing reached the card.
    expect(await service.renew(subscriptionId, ctx.organizationId, PERIOD_END)).toBe('skipped');
    expect(await as(async () => repo.findPeriodInvoice(subscriptionId, PERIOD_END))).toBeNull();
    expect(mockChargeToken).not.toHaveBeenCalled();
  });

  it('treats a second cancel as a no-op and keeps one history row', async () => {
    // The previous case cancelled this clinic; the operator's double click must not cancel it twice or write a second history row.
    expect((await cancel('Again')).status).toBe(200);
    expect(await prisma.organizationStatusChange.count({ where: { organization_id: ctx.organizationId, to_status: 'cancelled' } })).toBe(1);
    expect(await as(async () => repo.findById(subscriptionId, ctx.organizationId))).toMatchObject({ status: 'canceled' });
    expect(mockChargeToken).not.toHaveBeenCalled();
  });
});
