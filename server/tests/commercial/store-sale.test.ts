import type { PlatformRole } from '@prisma/client';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { createAdmin } from '../setup/platform';
import { runAsOrganization } from '../../src/shared/request-context';
import { fulfil } from '../../src/modules/billing-webhook/fulfilment.service';
import { resolve } from '../../src/modules/entitlement/entitlement.service';
import * as entitlementRepo from '../../src/modules/entitlement/entitlement.repository';
import * as sale from '../../src/modules/platform-billing/store-sale.service';

/**
 * 079 WP-24 T141-01 (LIFE-03) and #1219: an assisted sale, and the link that lets a refund name what it revokes.
 *
 * The clinic buys by manual collection - an operator agrees a price, takes InstaPay or Vodafone Cash, and records it - so the amount here is typed by the
 * seller and the point of the cases is that it is *recorded*: on the invoice line, on the payment, and on the audit entry beside it. The grant names the
 * line (`origin: 'purchase'`, `origin_ref: <line id>`), which is the column pair #1219 found empty.
 *
 * What each case is for:
 *  - a sale of a module a purchase would **not** grant is refused with its reason, and takes no money and leaves no right - the case a green suite was missing;
 *  - a sale that fails to write leaves **no right**, because the grants are one transaction;
 *  - the same fulfilment key grants once, so a redelivered callback or a retried sale replays;
 *  - a sale without a live support session is refused - the operator is acting on the clinic's account;
 *  - a refund of one line of two takes back that line's capability and leaves the other;
 *  - a refund of a line whose grant was superseded revokes the live head the chain leads to, and leaves the chain readable.
 */
describe('an assisted store sale (T141-01)', () => {
  let ctx: SeededContext;
  let admin: { id: string; role: PlatformRole };
  let sessionId: string;
  const as = <T>(fn: () => Promise<T>) => runAsOrganization(ctx.organizationId, fn);
  const modules = async () => (await resolve(ctx.organizationId)).modules;

  const sell = (lines: sale.SaleLineInput[], overrides: Partial<sale.AssistedSaleInput> = {}) =>
    sale.assistedSale(ctx.organizationId, {
      support_session_id: sessionId,
      accepted_by: 'Dr Nora, clinic owner',
      proof: 'InstaPay 8871',
      reason: 'Agreed on the phone',
      lines,
      ...overrides,
    }, admin);

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    await createAdmin({ role: 'platform_owner' });
    const row = await prisma.platformAdmin.findFirstOrThrow({ where: { role: 'platform_owner' } });
    admin = { id: row.id, role: 'platform_owner' };
    // A small plan, so the modules this suite sells are genuinely not held: the seeded clinic is on Enterprise, which carries everything.
    const plan = await prisma.plan.create({ data: {
      code: 't141-store', name: 'Store test', name_ar: 'اختبار المتجر', price_monthly: '99.00', price_yearly: '990.00',
      is_public: false, limits: {}, module_keys: ['core.patients', 'core.scheduling', 'core.encounters', 'core.admin'],
    } });
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { plan_id: plan.id, status: 'active' } });
    const now = new Date();
    const session = await prisma.supportSession.create({ data: {
      organization_id: ctx.organizationId, platform_admin_id: admin.id, target_user_id: ctx.userId,
      mode: 'full', ticket_reference: 'T141-TEST', reason: 'assisted sale', minutes: 60,
      status: 'active', started_at: now, expires_at: new Date(now.getTime() + 3_600_000),
    } });
    sessionId = session.id;
  });
  afterAll(disconnectDb);

  it('refuses a module a purchase would not grant, and takes nothing', async () => {
    // `derm.chart` is a dermatology module and this clinic runs dentistry, so a grant for it would entitle nothing: the resolver gates every specialty module
    // on the specialty, and the clinic would pay and the API would keep refusing. The refusal carries the store's own reason.
    const failure = await sell([{ module_key: 'derm.chart', amount: '100.00' }]).then(
      () => { throw new Error('the sale must be refused'); },
      (error: { status: number; message: string; details?: { key: string }[] }) => error
    );
    expect(failure.status).toBe(409);
    expect(failure.message).toBe('errors.module_withheld');
    expect(failure.details?.[0]?.key).toBe('errors.withheld.specialty');

    // A dependent module is the same defect one step earlier: the resolver withholds it until its prerequisite is held, so the sale names the prerequisite
    // instead of taking money for a capability the API keeps refusing.
    const dependent = await sell([{ module_key: 'core.communication.automations.all', amount: '80.00' }]).then(
      () => { throw new Error('the sale must be refused'); },
      (error: { status: number; message: string; details?: { field: string; key: string }[] }) => error
    );
    expect(dependent.status).toBe(409);
    expect(dependent.message).toBe('errors.module_needs_prerequisite');
    expect(dependent.details?.find((detail) => detail.field === 'prerequisite')?.key).toBeTruthy();

    // A key that is not a module at all cannot be warned about by the store read, so it is refused here.
    await expect(sell([{ module_key: 'core.not.a.module', amount: '100.00' }])).rejects.toMatchObject({ status: 400 });
    // And a zero price would record a paid invoice and a grant for nothing.
    await expect(sell([{ module_key: 'core.reports', amount: '0.00' }])).rejects.toMatchObject({ status: 400 });

    // Nothing was written: no invoice, no line, no payment, no grant.
    expect(await prisma.platformInvoice.count({ where: { organization_id: ctx.organizationId } })).toBe(0);
    expect(await prisma.platformPayment.count({ where: { organization_id: ctx.organizationId } })).toBe(0);
    expect(await prisma.featureGrant.count({ where: { organization_id: ctx.organizationId } })).toBe(0);
  });

  it("writes all of a sale's grants or none of them", async () => {
    // The table holds `(kind = 'permanent') = (ends_at IS NULL)`, so the second row cannot be written. The first must not survive it: a sale that failed on
    // its second line would otherwise leave a capability nobody paid for.
    const base = { organization_id: ctx.organizationId, scope: 'organization', origin: 'purchase', origin_ref: 'atomicity-probe', reason: 'atomicity probe', created_by: null };
    await expect(entitlementRepo.replaceGrants([
      { ...base, feature_key: 'core.reports', kind: 'permanent', ends_at: null },
      { ...base, feature_key: 'core.documents', kind: 'permanent', ends_at: new Date() },
    ])).rejects.toBeTruthy();
    expect(await prisma.featureGrant.count({ where: { organization_id: ctx.organizationId } })).toBe(0);
  });

  it('grants once for one fulfilment key, and replays on a second call', async () => {
    const sold = await sell([{ module_key: 'core.reports', amount: '250.00' }]);
    expect(sold.outcome).toBe('granted');
    expect(await modules()).toContain('core.reports');

    const line = await prisma.platformInvoiceLine.findFirstOrThrow({ where: { invoice_id: sold.invoice_id } });
    expect(line.charged_amount_minor).toBe(25000n);
    // The link #1219 found empty: the grant names the line that bought it.
    const grant = await prisma.featureGrant.findFirstOrThrow({ where: { organization_id: ctx.organizationId, feature_key: 'core.reports' } });
    expect(grant).toMatchObject({ origin: 'purchase', origin_ref: line.id, kind: 'permanent', superseded_by: null });

    const replay = await fulfil(
      { organization_id: ctx.organizationId, idempotency_key: `store-sale:${sold.invoice_id}`, kind: 'store_sale' },
      async () => { throw new Error('the work must not run a second time'); }
    );
    expect(replay.outcome).toBe('replayed');
    expect(await prisma.featureGrant.count({ where: { organization_id: ctx.organizationId, feature_key: 'core.reports' } })).toBe(1);
  });

  it('refuses a sale without a live support session', async () => {
    await expect(sell([{ module_key: 'core.documents', amount: '50.00' }], {
      support_session_id: '00000000-0000-4000-8000-000000000000',
    })).rejects.toMatchObject({ status: 403 });
    expect(await prisma.featureGrant.count({ where: { organization_id: ctx.organizationId, feature_key: 'core.documents' } })).toBe(0);
  });

  it('refunds one line of two and leaves the other capability alone', async () => {
    const sold = await sell([
      { module_key: 'core.reports', amount: '120.00' },
      { module_key: 'core.documents', amount: '80.00' },
    ]);
    expect(await modules()).toEqual(expect.arrayContaining(['core.reports', 'core.documents']));
    const lines = await prisma.platformInvoiceLine.findMany({ where: { invoice_id: sold.invoice_id }, orderBy: { sort_order: 'asc' } });
    const [first, second] = lines;
    expect(second).toBeTruthy();

    const refunded = await sale.refundLine(first.id, { reason: 'The clinic changed its mind' }, admin);
    expect(refunded.revoked).toEqual(['core.reports']);
    const after = await modules();
    expect(after).not.toContain('core.reports');
    expect(after).toContain('core.documents');
    // The money came back on the same invoice, as a credit note - not by voiding it. A platform invoice is credited by a `PlatformCreditNote`
    // (`platform_credit_notes`, keyed to the platform invoice); `CreditNote` is the clinic's own patient-invoice table and must stay untouched here.
    const notes = await prisma.platformCreditNote.findMany({ where: { invoice_id: sold.invoice_id } });
    expect(notes).toHaveLength(1);
    expect(notes[0].id).toBe(refunded.credit_note_id);
    expect(Number(notes[0].total)).toBe(120);
    // And it names the payment the money came back through, so the books and the gateway agree on which collection was reversed.
    const paid = await prisma.platformPayment.findFirstOrThrow({ where: { invoice_id: sold.invoice_id } });
    expect(notes[0].payment_id).toBe(paid.id);
    expect(await prisma.creditNote.count({ where: { organization_id: ctx.organizationId } })).toBe(0);

    // A second refund of the same line is a refusal, not a second revocation: the chain's head has already ended.
    await expect(sale.refundLine(first.id, { reason: 'again' }, admin)).rejects.toMatchObject({ status: 409 });
  });

  it('revokes the live head of a superseded chain and leaves the chain readable', async () => {
    const sold = await sell([{ module_key: 'dental.chart', amount: '300.00' }]);
    const line = await prisma.platformInvoiceLine.findFirstOrThrow({ where: { invoice_id: sold.invoice_id } });
    // An upgrade after the sale: a new live grant for the same capability, from a different purchase, so the row naming this line is now history.
    await as(() => entitlementRepo.replaceGrant({
      organization_id: ctx.organizationId, feature_key: 'dental.chart', scope: 'organization', kind: 'permanent', ends_at: null,
      origin: 'upgrade', origin_ref: 'upgrade-1', reason: 'Upgraded to the annual right',
    }));
    const chain = await prisma.featureGrant.findMany({ where: { organization_id: ctx.organizationId, feature_key: 'dental.chart' }, orderBy: { revision: 'asc' } });
    expect(chain).toHaveLength(2);
    expect(chain[0]).toMatchObject({ origin_ref: line.id, superseded_by: chain[1].id });
    expect(chain[1]).toMatchObject({ superseded_by: null });

    const refunded = await sale.refundLine(line.id, { reason: 'Refunded the annual right' }, admin);
    expect(refunded.revoked).toEqual(['dental.chart']);
    expect(await modules()).not.toContain('dental.chart');

    // Three rows now: the purchase, the upgrade it was superseded by, and the revocation that ended the head. Nothing was deleted.
    const after = await prisma.featureGrant.findMany({ where: { organization_id: ctx.organizationId, feature_key: 'dental.chart' }, orderBy: { revision: 'asc' } });
    expect(after).toHaveLength(3);
    expect(after[2]).toMatchObject({ origin: 'refund', origin_ref: line.id, superseded_by: null });
    expect(after[2].ends_at).not.toBeNull();
  });
});
