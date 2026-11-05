import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { runAsOrganization } from '../../src/shared/request-context';
import * as state from '../../src/modules/subscription/subscription.state';
import * as repo from '../../src/modules/subscription/subscription.repository';
import * as invoices from '../../src/modules/subscription/subscription.invoices';

/** 032 (MVP v1.27 §25 rules B2, B7–B10, B13–B14, B20; research R2, R11): transitions, the clinic status, revenue movements. */
const DAY = 24 * 60 * 60 * 1000;

describe('subscription state', () => {
  let ctx: SeededContext;
  let planId: string;
  let proId: string;
  const as = <T>(fn: () => Promise<T>) => runAsOrganization(ctx.organizationId, fn);
  const live = () => as(async () => (await repo.findLive(ctx.organizationId))!);
  const org = () => prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
  const movements = () => prisma.revenueMovement.findMany({ where: { organization_id: ctx.organizationId }, orderBy: { occurred_at: 'asc' } });
  let invoice: { id: string };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    planId = (await prisma.plan.create({ data: { code: 'clinic', name: 'Clinic', name_ar: 'العيادة', price_monthly: '299.00', price_yearly: '2990.00', is_public: true, limits: {}, module_keys: [] } })).id;
    proId = (await prisma.plan.create({ data: { code: 'pro', name: 'Pro', name_ar: 'المتقدمة', price_monthly: '499.00', price_yearly: '4990.00', is_public: true, limits: {}, module_keys: [] } })).id;
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status: 'trialing', trial_ends_at: new Date(Date.now() + 5 * DAY) } });
    await as(() => repo.create({ organization_id: ctx.organizationId, plan_id: planId, cycle: 'monthly', method: 'card', status: 'incomplete' }));
    invoice = await as(() => invoices.createDraft({ organization_id: ctx.organizationId, subscription_id: null, kind: 'manual', lines: [{ description: 'x', description_ar: 'x', unit_halalas: 100, amount_halalas: 100 }] }));
  });
  afterAll(disconnectDb);

  it('activates on the first payment: period from the payment date, clinic active with the plan, trial ended, a new movement', async () => {
    const at = new Date('2026-11-01T10:00:00Z');
    expect(await as(async () => state.applyPaid(await live(), invoice, at, { kind: 'owner', id: ctx.userId }))).toBe(true);
    const sub = await live();
    expect(sub).toMatchObject({ status: 'active', current_period_start: at, current_period_end: new Date('2026-12-01T10:00:00Z'), first_paid_at: at });
    expect(await org()).toMatchObject({ status: 'active', plan_id: planId, trial_ends_at: null });
    expect((await movements()).map((m) => [m.kind, String(m.mrr_before), String(m.mrr_after)])).toEqual([['new', '0', '299']]);
    // A repeat of the same confirmation changes nothing.
    expect(await as(async () => state.applyPaid(await live(), invoice, at, { kind: 'system' }))).toBe(false);
  });

  it('goes past due on a failed charge with retries on days 1, 3 and 7, the clinic past due (cause payment_failed)', async () => {
    const at = new Date('2026-12-01T10:00:00Z');
    const first = await as(async () => state.applyFailed(await live(), at, { kind: 'soft', code: 'insufficient_funds' }));
    expect(first.next_retry_at).toEqual(new Date(at.getTime() + DAY));
    expect(await org()).toMatchObject({ status: 'past_due', status_cause: 'payment_failed' });
    const second = await as(async () => state.applyFailed(await live(), new Date(at.getTime() + DAY), { kind: 'soft', code: 'insufficient_funds' }));
    expect(second.next_retry_at).toEqual(new Date(at.getTime() + 3 * DAY));
    const third = await as(async () => state.applyFailed(await live(), new Date(at.getTime() + 3 * DAY), { kind: 'soft', code: 'insufficient_funds' }));
    expect(third.next_retry_at).toEqual(new Date(at.getTime() + 7 * DAY));
    const last = await as(async () => state.applyFailed(await live(), new Date(at.getTime() + 7 * DAY), { kind: 'soft', code: 'insufficient_funds' }));
    expect(last.next_retry_at).toBeNull();
    expect((await live()).past_due_since).toEqual(at);
  });

  it('recovers a past-due subscription on payment without moving its dates or the recurring amount', async () => {
    const before = await live();
    await as(async () => state.applyPaid(await live(), invoice, new Date('2026-12-09T08:00:00Z'), { kind: 'owner', id: ctx.userId }));
    const after = await live();
    expect(after).toMatchObject({ status: 'active', past_due_since: null, retry_count: 0, next_retry_at: null });
    expect(after.current_period_end).toEqual(before.current_period_end);
    expect((await org()).status).toBe('active');
    expect((await movements()).length).toBe(1);
  });

  it('stops retrying after a hard decline and suspends when the grace ends, churning the amount; payment reactivates', async () => {
    const at = new Date('2027-01-01T10:00:00Z');
    expect((await as(async () => state.applyFailed(await live(), at, { kind: 'hard', code: 'expired_card' }))).next_retry_at).toBeNull();
    expect((await live()).hard_declined).toBe(true);
    expect(await as(async () => state.applyUnpaid(await live(), new Date(at.getTime() + 14 * DAY)))).toBe(true);
    expect(await org()).toMatchObject({ status: 'suspended', status_cause: 'payment_failed' });
    const paidAt = new Date(at.getTime() + 20 * DAY);
    await as(async () => state.applyPaid(await live(), invoice, paidAt, { kind: 'owner', id: ctx.userId }));
    expect((await org()).status).toBe('active');
    // Audit FIN-11 (D17): the recovery of an unpaid subscription starts a fresh period on the payment date.
    expect((await live()).current_period_start).toEqual(paidAt);
    expect((await live()).current_period_end!.getTime()).toBeGreaterThan(paidAt.getTime() + 27 * DAY);
    expect((await movements()).map((m) => m.kind)).toEqual(['new', 'churn', 'reactivation']);
  });

  it('never lifts an operator suspension', async () => {
    await as(async () => state.applyFailed(await live(), new Date('2027-02-01T10:00:00Z'), { kind: 'soft', code: null }));
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status: 'suspended', status_cause: 'operator' } });
    await as(async () => state.applyPaid(await live(), invoice, new Date('2027-02-02T10:00:00Z'), { kind: 'owner', id: ctx.userId }));
    expect(await org()).toMatchObject({ status: 'suspended', status_cause: 'operator' });
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status: 'active', status_cause: 'operator' } });
  });

  it('upgrades with an expansion, applies a scheduled downgrade at renewal with a contraction, and cancels with a churn', async () => {
    const pro = (await prisma.plan.findUniqueOrThrow({ where: { id: proId } }));
    await as(async () => state.applyUpgrade(await live(), pro, invoice, new Date('2027-02-10T10:00:00Z'), { kind: 'owner', id: ctx.userId }));
    expect((await live()).plan_id).toBe(proId);
    expect((await org()).plan_id).toBe(proId);
    await as(async () => repo.update((await live()).id, { scheduled_plan_id: planId, current_period_start: new Date('2027-02-01T10:00:00Z'), current_period_end: new Date('2027-03-01T10:00:00Z') }));
    const end = (await live()).current_period_end!;
    await as(async () => state.applyRenewed(await live(), invoice, end));
    const renewed = await live();
    expect(renewed).toMatchObject({ plan_id: planId, scheduled_plan_id: null, current_period_start: end });
    await as(async () => state.applyCanceled(await live(), new Date('2027-04-01T10:00:00Z'), { kind: 'system' }));
    expect(await org()).toMatchObject({ status: 'cancelled' });
    expect((await movements()).map((m) => m.kind).slice(-3)).toEqual(['expansion', 'contraction', 'churn']);
    expect(await as(() => repo.findLive(ctx.organizationId))).toBeNull();
  });
});
