import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { runAsOrganization } from '../../src/shared/request-context';
import * as invoices from '../../src/modules/subscription/subscription.invoices';
import { openRevision } from '../../src/modules/plan/plan-offer.service';

/**
 * 079 WP-07 T130-02 (COMM-11): what a document charged, and the revision it came from.
 *
 * The decided rule: a price change applies from the renewal that follows it, and the invoice keeps the price it actually charged. What is proven here is
 * the second half - an issued line carries its charged amount in the units it was quoted in and the revision behind it, and repricing the plan afterwards
 * changes neither. The first half is proven where the renewal is priced: `pricedPlanLine` takes the offer in force at the period start, so a renewal after
 * a change is charged the new price and the line records the revision it was charged at.
 */
const plan = async (code: string, monthly: string) =>
  prisma.plan.create({ data: { code, name: `Plan ${code}`, name_ar: `باقة ${code}`, price_monthly: monthly, price_yearly: '0', module_keys: [], limits: {} } });

describe('the charged price and the revision behind it (T130-02)', () => {
  let ctx: SeededContext;
  const as = <T,>(fn: () => Promise<T>) => runAsOrganization(ctx.organizationId, fn);

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });
  afterAll(disconnectDb);

  it('prices a line from the offer in force at the period start, and records that revision', async () => {
    const p = await plan('SNAP-A', '299.00');
    const offer = await prisma.$transaction((tx) => openRevision(tx, { plan_id: p.id, cycle: 'monthly', price_minor: 34900n, currency: 'SAR', effective_from: new Date('2026-11-01T00:00:00Z') }, null));

    const line = await invoices.pricedPlanLine({ ...p, price_monthly: p.price_monthly.toString() } as never, 'monthly', new Date('2026-11-15T00:00:00Z'), new Date('2026-12-15T00:00:00Z'));

    expect(line.unit_halalas).toBe(34900);
    expect(line.offer_revision_id).toBe(offer.id);
    expect(line.charged_amount_minor).toBe(34900n);
    expect(line.charged_currency).toBe('SAR');
    expect(line.charged_minor_digits).toBe(2);
  });

  it('keeps the charged amount and the revision on an issued invoice after the plan is repriced', async () => {
    const p = await plan('SNAP-B', '299.00');
    const first = await prisma.$transaction((tx) => openRevision(tx, { plan_id: p.id, cycle: 'monthly', price_minor: 29900n, currency: 'SAR', effective_from: new Date('2026-01-01T00:00:00Z') }, null));
    const line = await invoices.pricedPlanLine({ ...p, price_monthly: p.price_monthly.toString() } as never, 'monthly', new Date('2026-02-01T00:00:00Z'), new Date('2026-03-01T00:00:00Z'));
    const issued = await as(async () => invoices.issue((await as(() => invoices.createDraft({ organization_id: ctx.organizationId, subscription_id: null, kind: 'subscription', lines: [line] }))).id, ctx.organizationId));

    // A later price change: the plan row and a new revision both move, and the issued document must not.
    await prisma.plan.update({ where: { id: p.id }, data: { price_monthly: '499.00' } });
    await prisma.$transaction((tx) => openRevision(tx, { plan_id: p.id, cycle: 'monthly', price_minor: 49900n, currency: 'SAR', effective_from: new Date('2026-03-01T00:00:00Z') }, null));

    const stored = await prisma.platformInvoiceLine.findFirstOrThrow({ where: { invoice_id: issued.id } });
    expect(stored.amount.toString()).toBe('299');
    expect(stored.charged_amount_minor).toBe(29900n);
    expect(stored.offer_revision_id).toBe(first.id);
  });

  it('prices at the earliest revision when the period starts before any revision was in force, and records it', async () => {
    // `openRevision` defaults `effective_from` to now, so a period that starts earlier is the ordinary case rather than a corner: the fallback must not
    // reach the mutable plan row, or the repricing this unit closes comes back through the other door.
    const p = await plan('SNAP-E', '299.00');
    const earliest = await prisma.$transaction((tx) => openRevision(tx, { plan_id: p.id, cycle: 'monthly', price_minor: 27900n, currency: 'SAR', effective_from: new Date('2026-06-01T00:00:00Z') }, null));

    const line = await invoices.pricedPlanLine({ ...p, price_monthly: p.price_monthly.toString() } as never, 'monthly', new Date('2026-05-01T00:00:00Z'), new Date('2026-06-01T00:00:00Z'));

    expect(line.unit_halalas).toBe(27900);
    expect(line.offer_revision_id).toBe(earliest.id);
  });

  it('writes a credit in the same scale as the line it credits, not in the document two-digit space', async () => {
    // A plan quoted in a three-digit currency: 5.000 is 5000 minor units, and the document's arithmetic is in halalas, so 500 halalas must be written as
    // 5000 beside digits 3 - writing 500 there reads as 0.500 and credits a thousandth of what was paid.
    const p = await plan('SNAP-F', '299.00');
    const offer = await prisma.$transaction((tx) => openRevision(tx, { plan_id: p.id, cycle: 'monthly', price_minor: 5000n, currency: 'KWD', minor_digits: 3, effective_from: new Date('2026-01-01T00:00:00Z') }, null));
    const line = await invoices.pricedPlanLine({ ...p, price_monthly: p.price_monthly.toString() } as never, 'monthly', new Date('2026-02-01T00:00:00Z'), new Date('2026-03-01T00:00:00Z'));

    expect(line.unit_halalas).toBe(500);
    expect(line.charged_amount_minor).toBe(5000n);
    expect(line.charged_minor_digits).toBe(3);
    expect(invoices.inScale(500, 3)).toBe(5000n);
    expect(invoices.inScale(500, 2)).toBe(500n);
    expect(offer.currency).toBe('KWD');
  });

  it('prices from the plan row when no revision has been published, and records no revision', async () => {
    const p = await plan('SNAP-C', '199.00');

    const line = await invoices.pricedPlanLine({ ...p, price_monthly: p.price_monthly.toString() } as never, 'monthly', new Date('2026-05-01T00:00:00Z'), new Date('2026-06-01T00:00:00Z'));

    expect(line.unit_halalas).toBe(19900);
    expect(line.offer_revision_id).toBeNull();
    expect(line.charged_amount_minor).toBe(19900n);
  });

  it('charges the revision in force at the renewal, not the one that was in force when the subscription started', async () => {
    const p = await plan('SNAP-D', '299.00');
    const old = await prisma.$transaction((tx) => openRevision(tx, { plan_id: p.id, cycle: 'monthly', price_minor: 29900n, currency: 'SAR', effective_from: new Date('2026-01-01T00:00:00Z') }, null));
    const next = await prisma.$transaction((tx) => openRevision(tx, { plan_id: p.id, cycle: 'monthly', price_minor: 32900n, currency: 'SAR', effective_from: new Date('2026-03-01T00:00:00Z') }, null));

    const before = await invoices.pricedPlanLine({ ...p, price_monthly: p.price_monthly.toString() } as never, 'monthly', new Date('2026-02-01T00:00:00Z'), new Date('2026-03-01T00:00:00Z'));
    const after = await invoices.pricedPlanLine({ ...p, price_monthly: p.price_monthly.toString() } as never, 'monthly', new Date('2026-03-01T00:00:00Z'), new Date('2026-04-01T00:00:00Z'));

    expect({ price: before.unit_halalas, revision: before.offer_revision_id }).toEqual({ price: 29900, revision: old.id });
    expect({ price: after.unit_halalas, revision: after.offer_revision_id }).toEqual({ price: 32900, revision: next.id });
  });
});
