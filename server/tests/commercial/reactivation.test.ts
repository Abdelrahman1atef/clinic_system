import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { runAsOrganization } from '../../src/shared/request-context';
import * as state from '../../src/modules/subscription/subscription.state';
import * as repo from '../../src/modules/subscription/subscription.repository';
import * as invoices from '../../src/modules/subscription/subscription.invoices';

/**
 * 079 WP-07 T070-01 (COMM-05): reactivation restores access without rebuilding anything.
 *
 * The path is the product's own: a cancelled clinic comes back only as `active`, through a new subscription paid after its own ended
 * (`subscription.state.ts:64-65`), so the case ends the first subscription with `applyCanceled`, creates the second the way checkout does (`repo.create` with
 * status `incomplete`) and pays it with `state.applyPaid` - the same function the first payment goes through.
 *
 * The assertion COMM-05 asks for is not "records are readable", which a rebuilt clinic would pass. It is that the rows the clinic had before the
 * cancellation are the rows it has after reactivation, by id and by value: the patient, the invoice and the cancelled subscription itself.
 */
describe('reactivation (T070-01)', () => {
  let ctx: SeededContext;
  let planId: string;
  let firstSubscriptionId: string;
  let secondSubscriptionId: string;
  let invoiceId: string;
  let patientId: string;
  const DAY = 24 * 60 * 60 * 1000;
  const as = <T>(fn: () => Promise<T>) => runAsOrganization(ctx.organizationId, fn);
  const org = () => prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    planId = (await prisma.plan.create({ data: {
      code: 'clinic', name: 'Clinic', name_ar: 'العيادة', price_monthly: '299.00', price_yearly: '2990.00',
      is_public: true, limits: {}, module_keys: [],
    } })).id;
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status: 'trialing', trial_ends_at: new Date(Date.now() + 5 * DAY) } });
    patientId = (await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-T070-REACTIVATE',
      first_name: 'Returning', last_name: 'Patient', phone: '+966500007022' } })).id;
    const first = await as(() => repo.create({ organization_id: ctx.organizationId, plan_id: planId, cycle: 'monthly', method: 'card', status: 'incomplete' }));
    firstSubscriptionId = first.id;
    const invoice = await as(() => invoices.createDraft({ organization_id: ctx.organizationId, subscription_id: null, kind: 'manual',
      lines: [{ description: 'First period', description_ar: 'الفترة الأولى', unit_halalas: 29900, amount_halalas: 29900 }] }));
    invoiceId = invoice.id;
    await as(async () => state.applyPaid(await as(async () => (await repo.findLive(ctx.organizationId))!), invoice, new Date('2026-11-01T10:00:00Z'), { kind: 'owner', id: ctx.userId }));
    // The clinic stops: the subscription is ended now, which is the state a reactivation has to come back from.
    await as(async () => state.applyCanceled(await as(async () => (await repo.findLive(ctx.organizationId))!), new Date('2026-12-01T10:00:00Z'), { kind: 'owner', id: ctx.userId }));
  });
  afterAll(disconnectDb);

  it('comes back through a new subscription paid, and the rows it had before are the rows it has after', async () => {
    // Before: the clinic is cancelled and its subscription is ended.
    expect(await org()).toMatchObject({ status: 'cancelled' });
    const cancelled = await as(async () => repo.findById(firstSubscriptionId, ctx.organizationId));
    expect(cancelled).toMatchObject({ status: 'canceled' });

    // Reactivation, on the product's own path: a new subscription, paid.
    const second = await as(() => repo.create({ organization_id: ctx.organizationId, plan_id: planId, cycle: 'monthly', method: 'card', status: 'incomplete' }));
    secondSubscriptionId = second.id;
    const invoice = await as(() => invoices.createDraft({ organization_id: ctx.organizationId, subscription_id: null, kind: 'manual',
      lines: [{ description: 'Returning period', description_ar: 'فترة العودة', unit_halalas: 29900, amount_halalas: 29900 }] }));
    await as(async () => state.applyPaid(await as(async () => (await repo.findLive(ctx.organizationId))!), invoice, new Date('2027-01-01T10:00:00Z'), { kind: 'owner', id: ctx.userId }));

    // Access is back, on the plan the clinic had.
    expect(await org()).toMatchObject({ status: 'active', plan_id: planId });

    // And nothing was rebuilt: the patient is the same row with the same values, the first invoice is still there, and the ended subscription was not
    // deleted or replaced - it is the record of the period the clinic paid for, and reactivation adds a second one beside it.
    expect(await as(async () => prisma.patient.findUnique({ where: { id: patientId } }))).toMatchObject({ id: patientId, first_name: 'Returning', last_name: 'Patient' });
    // A subscription's invoice is a platform invoice (`subscription.invoices.createDraft` -> `platformInvoice`); `prisma.invoice` is the clinic's own invoice table and
    // never held this row. Read it with the product's reader, which is what a refund or a reconciliation would read too.
    expect((await as(async () => repo.findInvoice(invoiceId, ctx.organizationId)))?.id).toBe(invoiceId);
    expect(await as(async () => repo.findById(firstSubscriptionId, ctx.organizationId))).toMatchObject({ id: firstSubscriptionId, status: 'canceled' });
    expect(await as(async () => repo.findById(secondSubscriptionId, ctx.organizationId))).toMatchObject({ id: secondSubscriptionId, status: 'active' });
    expect(firstSubscriptionId).not.toBe(secondSubscriptionId);
  });

  it('records the return as an activation on the new subscription, not as a revival of the old one', async () => {
    const events = await prisma.subscriptionEvent.findMany({ where: { organization_id: ctx.organizationId }, orderBy: { created_at: 'asc' } });
    const forFirst = events.filter((row) => row.subscription_id === firstSubscriptionId).map((row) => row.kind);
    const forSecond = events.filter((row) => row.subscription_id === secondSubscriptionId).map((row) => row.kind);
    expect(forFirst).toContain('canceled');
    expect(forSecond).toContain('activated');
    // The cancelled subscription is not reactivated: nothing on it moves after the cancellation.
    expect(forFirst).not.toContain('recovered');
  });
});
