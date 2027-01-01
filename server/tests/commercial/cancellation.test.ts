import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { runAsOrganization } from '../../src/shared/request-context';
import * as state from '../../src/modules/subscription/subscription.state';
import * as repo from '../../src/modules/subscription/subscription.repository';
import * as invoices from '../../src/modules/subscription/subscription.invoices';
import * as service from '../../src/modules/subscription/subscription.service';
import { startAudit, waitForAudit } from '../setup/audit';

/**
 * 079 WP-07 T070-01 (COMM-05): cancellation, both meanings of it.
 *
 * **Scheduling** is what a clinic can do for itself: `POST /subscription/cancel` -> `service.setCancel(actor, true)`, which sets `cancel_at_period_end` and
 * records the request. The clinic keeps its access, because it paid for the period - ending access mid-period would take back time it bought. This file calls
 * `setCancel` directly rather than through supertest: the controller is `successResponse(res, await service.setCancel(...))` and nothing else, so the route
 * adds a permission check and a JSON envelope, not a step. What the case proves is the step: the flag, the event and the audit row.
 *
 * **Ending now** is the operator's, and it is a different path: `state.applyCanceled` sets the subscription `canceled`, syncs the clinic to `cancelled` and
 * records the event. Its only production caller today is `renew()` at a period end the clinic asked for - the platform's own cancel route moves the clinic
 * and leaves the subscription billing (#1218). So this case exercises the function the fix will have to call, and asserts what COMM-05 asks for: the
 * clinic's records are still there, the same rows, readable.
 */
describe('cancellation (T070-01)', () => {
  let ctx: SeededContext;
  let planId: string;
  let subscriptionId: string;
  let invoiceId: string;
  let patientId: string;
  const DAY = 24 * 60 * 60 * 1000;
  const as = <T>(fn: () => Promise<T>) => runAsOrganization(ctx.organizationId, fn);
  const live = () => as(async () => (await repo.findLive(ctx.organizationId))!);
  const org = () => prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
  const events = () => prisma.subscriptionEvent.findMany({ where: { organization_id: ctx.organizationId }, orderBy: { created_at: 'asc' } });

  beforeAll(async () => {
    await resetDb();
    // The audit row is queued (spec §17: the write never delays the response), so this suite starts the in-process worker and waits for it below.
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    planId = (await prisma.plan.create({ data: {
      code: 'clinic', name: 'Clinic', name_ar: 'العيادة', price_monthly: '299.00', price_yearly: '2990.00',
      is_public: true, limits: {}, module_keys: [],
    } })).id;
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status: 'trialing', trial_ends_at: new Date(Date.now() + 5 * DAY) } });
    const sub = await as(() => repo.create({ organization_id: ctx.organizationId, plan_id: planId, cycle: 'monthly', method: 'card', status: 'incomplete' }));
    subscriptionId = sub.id;
    const invoice = await as(() => invoices.createDraft({ organization_id: ctx.organizationId, subscription_id: null, kind: 'manual',
      lines: [{ description: 'First period', description_ar: 'الفترة الأولى', unit_halalas: 29900, amount_halalas: 29900 }] }));
    invoiceId = invoice.id;
    // A record that must survive a cancellation, and that a rebuilt clinic would not have.
    patientId = (await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-T070-CANCEL',
      first_name: 'Cancelled', last_name: 'Patient', phone: '+966500007021' } })).id;
    // Activate: the period starts at the payment date, so the subscription is one a clinic can cancel.
    await as(async () => state.applyPaid(await live(), invoice, new Date('2026-11-01T10:00:00Z'), { kind: 'owner', id: ctx.userId }));
  });
  afterAll(disconnectDb);

  const actor = () => ({ organization_id: ctx.organizationId, branch_id: ctx.branchId, id: ctx.userId });
  const meta = { ip_address: '127.0.0.1', user_agent: 'jest' };

  it('schedules the end of the period instead of ending access: the flag, the event and the audit row, and the clinic stays active', async () => {
    const before = await live();
    expect(before).toMatchObject({ status: 'active', cancel_at_period_end: false });

    await as(() => service.setCancel(actor(), true, meta));

    const after = await live();
    // The subscription and the clinic are both untouched in the only sense that matters to the clinic: it still has what it paid for.
    expect(after).toMatchObject({ id: subscriptionId, status: 'active', cancel_at_period_end: true, current_period_end: before.current_period_end });
    expect(await org()).toMatchObject({ status: 'active' });
    const recorded = await events();
    expect(recorded.map((row) => row.kind)).toContain('cancel_requested');
    // The row does not have to exist when the call returns - it is queued. Wait for it, then count: a case that reads the count straight away tests the
    // queue's timing, not the audit trail.
    await waitForAudit({ organization_id: ctx.organizationId, entity_type: 'subscription', description: 'cancel_at_period_end' });
    expect(await prisma.auditLog.count({ where: { organization_id: ctx.organizationId, entity_type: 'subscription', description: 'cancel_at_period_end' } })).toBe(1);
  });

  it('resumes by clearing the flag, and records that too', async () => {
    await as(() => service.setCancel(actor(), false, meta));
    expect(await live()).toMatchObject({ status: 'active', cancel_at_period_end: false });
    expect((await events()).map((row) => row.kind)).toContain('resumed');
    await waitForAudit({ organization_id: ctx.organizationId, entity_type: 'subscription', description: 'resume' });
    expect(await prisma.auditLog.count({ where: { organization_id: ctx.organizationId, entity_type: 'subscription', description: 'resume' } })).toBe(1);
    // Scheduling and resuming is not a state change: the clinic was never moved off active, so nothing was rebuilt on the way back.
    expect(await org()).toMatchObject({ status: 'active' });
  });

  it('ends the subscription and the clinic when the cancellation is taken now, and leaves the records where they are', async () => {
    const at = new Date('2026-12-01T10:00:00Z');
    expect(await as(async () => state.applyCanceled(await live(), at, { kind: 'owner', id: ctx.userId }))).toBe(true);

    // `findLive` excludes a cancelled subscription by design (`subscription.repository.ts`), so the ended row is read by id: a null from `live()` is the product
    // answering correctly, not the row being gone.
    expect(await live()).toBeNull();
    expect(await as(async () => repo.findById(subscriptionId, ctx.organizationId))).toMatchObject({ id: subscriptionId, status: 'canceled' });
    expect(await org()).toMatchObject({ status: 'cancelled' });
    expect((await events()).map((row) => row.kind)).toContain('canceled');

    // COMM-05's sentence is that a cancellation keeps records readable - so the assertion is the same rows, not merely that a count is non-zero.
    const patient = await as(async () => prisma.patient.findUnique({ where: { id: patientId } }));
    expect(patient).toMatchObject({ id: patientId, first_name: 'Cancelled', last_name: 'Patient', status: 'active' });
    // The subscription's invoice is a platform invoice (`subscription.invoices.createDraft` -> `platformInvoice`), not a clinic `invoice` row: read it with the
    // product's own reader rather than the wrong table.
    const invoice = await as(async () => repo.findInvoice(invoiceId, ctx.organizationId));
    expect(invoice).not.toBeNull();
    expect(invoice!.id).toBe(invoiceId);
    // And the subscription itself is a record too: the cancelled row is still readable, with its period intact.
    expect(await as(async () => repo.findById(subscriptionId, ctx.organizationId))).toMatchObject({ status: 'canceled', current_period_start: new Date('2026-11-01T10:00:00Z') });
  });
});
