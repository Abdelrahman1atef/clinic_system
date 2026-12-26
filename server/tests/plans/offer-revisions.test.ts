import { prisma, resetDb, disconnectDb } from '../setup/db';
import { offerAt, openRevision, requireOffer } from '../../src/modules/plan/plan-offer.service';

/**
 * 079 WP-07 T130-01 (COMM-11): an immutable offer revision, and the requote rule.
 *
 * The cases are the ones the task names: a historical replay reproduces an old quote exactly, an expired offer cannot be confirmed without a fresh one, and
 * repricing does not change what a revision already says. The third is the one a "just update the price" implementation passes and this one must not.
 */
const T1 = new Date('2026-01-01T00:00:00Z');
const T2 = new Date('2026-03-01T00:00:00Z');
const T3 = new Date('2026-06-01T00:00:00Z');
const DAY = 86_400_000;

let planId: string;
const inTx = <T,>(work: (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => Promise<T>) => prisma.$transaction(work);

beforeAll(async () => {
  await resetDb();
  planId = (await prisma.plan.create({ data: { code: 'offer-test', name: 'Offer test', name_ar: 'عرض', currency: 'SAR', module_keys: ['core.patients'] } })).id;
});
afterAll(disconnectDb);

describe('offer revisions (T130-01)', () => {
  it('reproduces a quote from before a repricing exactly, and answers the new price only after it', async () => {
    await inTx((tx) => openRevision(tx, { plan_id: planId, cycle: 'monthly', price_minor: 10_000n, currency: 'SAR', tax_basis: 'vat', tax_rate_bp: 1500, rate_version: 'vat-2026', effective_from: T1 }, null));
    await inTx((tx) => openRevision(tx, { plan_id: planId, cycle: 'monthly', price_minor: 15_000n, currency: 'SAR', tax_basis: 'vat', tax_rate_bp: 1500, rate_version: 'vat-2026', effective_from: T2 }, null));

    // The replay: what a document issued in February was quoted at, recomputed from the inputs rather than remembered.
    const february = await offerAt(prisma, planId, 'monthly', new Date(T2.getTime() - DAY));
    expect(february).toMatchObject({ revision: 1, price_minor: 10_000n, currency: 'SAR', minor_digits: 2, tax_basis: 'vat', tax_rate_bp: 1500, rate_version: 'vat-2026', rounding_rule: 'half_up' });
    // The repricing took effect where it said it would, and not before.
    expect((await offerAt(prisma, planId, 'monthly', T2))?.revision).toBe(2);
    expect((await offerAt(prisma, planId, 'monthly', T3))?.price_minor).toBe(15_000n);
  });

  it('leaves the earlier revision untouched when a new one is published', async () => {
    const first = await prisma.planOfferRevision.findFirstOrThrow({ where: { plan_id: planId, revision: 1 } });
    expect(first.price_minor).toBe(10_000n);
    // The only thing that moved is the window it ends at: the revision a February invoice names still says what it said.
    expect(first.effective_to?.getTime()).toBe(T2.getTime());
    expect(first.effective_from.getTime()).toBe(T1.getTime());
  });

  it('refuses to confirm an offer whose window has passed, and answers again once a fresh one exists', async () => {
    // A plan whose only revision ended with no successor: the window before it started, and after the last one closed, both have no offer.
    const lonely = (await prisma.plan.create({ data: { code: 'offer-lonely', name: 'Lonely', name_ar: 'وحيد', currency: 'SAR', module_keys: [] } })).id;
    await inTx((tx) => openRevision(tx, { plan_id: lonely, cycle: 'yearly', price_minor: 1n, currency: 'SAR', effective_from: T1 }, null));
    await inTx(async (tx) => { await tx.planOfferRevision.updateMany({ where: { plan_id: lonely, effective_to: null }, data: { effective_to: T2 } }); });

    await expect(requireOffer(prisma, lonely, 'yearly', T3)).rejects.toMatchObject({ messageKey: 'errors.offer_expired' });
    await expect(requireOffer(prisma, lonely, 'yearly', new Date(T1.getTime() - DAY))).rejects.toMatchObject({ messageKey: 'errors.offer_expired' });

    // A fresh quote is what clears it - the caller asks again rather than being charged a price nobody offered.
    await inTx((tx) => openRevision(tx, { plan_id: lonely, cycle: 'yearly', price_minor: 2n, currency: 'SAR', effective_from: T2 }, null));
    expect(await requireOffer(prisma, lonely, 'yearly', T3)).toMatchObject({ price_minor: 2n, revision: 2 });
  });

  it('refuses a revision that does not start after the one in force, rather than leaving two offers claiming one instant', async () => {
    const clash = (await prisma.plan.create({ data: { code: 'offer-clash', name: 'Clash', name_ar: 'تعارض', currency: 'SAR', module_keys: [] } })).id;
    await inTx((tx) => openRevision(tx, { plan_id: clash, cycle: 'monthly', price_minor: 5n, currency: 'SAR', effective_from: T2 }, null));
    await expect(inTx((tx) => openRevision(tx, { plan_id: clash, cycle: 'monthly', price_minor: 6n, currency: 'SAR', effective_from: T2 }, null)))
      .rejects.toMatchObject({ messageKey: 'errors.offer_revision_order' });
    // And the refusal wrote nothing: one revision, still open.
    expect(await prisma.planOfferRevision.count({ where: { plan_id: clash } })).toBe(1);
    expect((await offerAt(prisma, clash, 'monthly', T3))?.price_minor).toBe(5n);
  });
});
