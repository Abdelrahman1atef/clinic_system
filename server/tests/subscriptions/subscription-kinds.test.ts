import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { runAsOrganization } from '../../src/shared/request-context';
import * as state from '../../src/modules/subscription/subscription.state';
import * as repo from '../../src/modules/subscription/subscription.repository';
import * as invoices from '../../src/modules/subscription/subscription.invoices';

/**
 * 079 WP-07 T068-01 (G11, G24; COMM-01, COMM-02): a subscription is not always a plan.
 *
 * `plan` is the product subscription this table has always held. `service` is an independent one - backup quota, hosting - and `software` a recurring
 * capability subscription. The sentence this file exists to hold is the one that justifies the kinds existing at all: **a service subscription lapsing
 * must leave clinical access and the clinic's own status alone.** A clinic whose hosting expired is still a clinic, and suspending it would take the
 * chart away over an invoice for something the chart does not depend on.
 *
 * The contrast case is here on purpose: the same transition on a plan subscription still suspends the clinic, so the guard is scoped rather than a quiet
 * weakening of the billing path everything else depends on.
 */
describe('079 WP-07 T068-01: a service subscription is not a plan', () => {
  let ctx: SeededContext;
  let planId: string;
  const as = <T>(fn: () => Promise<T>) => runAsOrganization(ctx.organizationId, fn);
  const org = () => prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    planId = (await prisma.plan.create({
      data: { code: 'clinic', name: 'Clinic', name_ar: 'العيادة', price_monthly: '299.00', price_yearly: '2990.00', is_public: true, limits: {}, module_keys: [] },
    })).id;
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status: 'active' } });
  });
  afterAll(disconnectDb);

  afterEach(async () => {
    // Movements and events first: both reference the subscription and neither is cascaded.
    await prisma.revenueMovement.deleteMany({ where: { organization_id: ctx.organizationId } });
    await prisma.subscriptionEvent.deleteMany({ where: { organization_id: ctx.organizationId } });
    await prisma.subscription.deleteMany({ where: { organization_id: ctx.organizationId } });
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status: 'active' } });
  });

  it('lapses without touching the clinic: unpaid, and the clinic exactly as it was', async () => {
    const before = await org();
    const service = await as(() =>
      repo.create({
        organization_id: ctx.organizationId,
        plan_id: null,
        kind: 'service',
        cycle: 'monthly',
        method: 'card',
        status: 'past_due',
        past_due_since: new Date('2026-12-01T00:00:00Z'),
      })
    );

    // The grace period ends unpaid - the transition that suspends a clinic on a plan subscription.
    expect(await as(() => state.applyUnpaid(service, new Date('2026-12-08T00:00:00Z')))).toBe(true);

    const after = await prisma.subscription.findUniqueOrThrow({ where: { id: service.id } });
    expect(after.status).toBe('unpaid');
    // The clinic is untouched - the same status and the same cause it had before the lapse, not merely "still active".
    const clinic = await org();
    expect(clinic.status).toBe(before.status);
    expect(clinic.status_cause).toBe(before.status_cause);
    // And the transition is still recorded on the subscription itself, so the service's own history is not lost by the guard.
    const events = await prisma.subscriptionEvent.findMany({ where: { subscription_id: service.id }, orderBy: { created_at: 'asc' } });
    expect(events.map((e) => e.kind)).toContain('unpaid');
  });

  it('activates on payment without writing a movement it has no plan for', async () => {
    // The money-in path, which is the half that would have shipped broken: the first successful payment of a service subscription moved the row to
    // active and then threw on the movement insert, so a retried webhook found it already active and took another path - the state moved, the money
    // record missing.
    const service = await as(() =>
      repo.create({ organization_id: ctx.organizationId, plan_id: null, kind: 'service', cycle: 'monthly', method: 'card', status: 'incomplete' })
    );
    const invoice = await as(() =>
      invoices.createDraft({
        organization_id: ctx.organizationId,
        subscription_id: null,
        kind: 'manual',
        lines: [{ description: 'hosting', description_ar: 'استضافة', unit_halalas: 5000, amount_halalas: 5000 }],
      })
    );

    expect(await as(() => state.applyPaid(service, invoice, new Date('2026-12-01T00:00:00Z'), { kind: 'system' }))).toBe(true);

    const after = await prisma.subscription.findUniqueOrThrow({ where: { id: service.id } });
    expect(after.status).toBe('active');
    // No plan, so no movement: `revenue_movements.plan_id` is NOT NULL, and a zero-amount row against a plan nobody bought would be a lie in the report.
    expect(await prisma.revenueMovement.count({ where: { organization_id: ctx.organizationId } })).toBe(0);
    // And the clinic is still untouched.
    expect(await org()).toMatchObject({ status: 'active' });
  });

  it('cancels without cancelling the clinic', async () => {
    const service = await as(() =>
      repo.create({ organization_id: ctx.organizationId, plan_id: null, kind: 'service', cycle: 'monthly', method: 'card', status: 'active' })
    );

    expect(await as(() => state.applyCanceled(service, new Date('2026-12-20T00:00:00Z'), { kind: 'owner', id: ctx.userId }))).toBe(true);

    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: service.id } })).status).toBe('canceled');
    expect(await org()).toMatchObject({ status: 'active' });
  });

  it('still suspends the clinic when the subscription that lapsed is the plan', async () => {
    // The contrast, and the reason the guard is scoped: the same transition on a plan subscription must behave exactly as it did.
    const plan = await as(() =>
      repo.create({
        organization_id: ctx.organizationId,
        plan_id: planId,
        kind: 'plan',
        cycle: 'monthly',
        method: 'card',
        status: 'past_due',
        past_due_since: new Date('2026-12-01T00:00:00Z'),
      })
    );

    expect(await as(() => state.applyUnpaid(plan, new Date('2026-12-08T00:00:00Z')))).toBe(true);

    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: plan.id } })).status).toBe('unpaid');
    expect(await org()).toMatchObject({ status: 'suspended', status_cause: 'payment_failed' });
  });
});
