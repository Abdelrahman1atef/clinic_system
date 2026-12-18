import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, type PlatformSessionInfo } from '../setup/platform';
import { report } from '../../src/modules/platform-billing/platform-billing.revenue';

/**
 * 032 T021 (MVP v1.27 §25 rule B20; research R11; SC-004): revenue figures from a hand-built ledger, checked against
 * values computed by hand — MRR, ARR, ARPA, the flows, logo and revenue churn, trial conversion, and what was invoiced
 * net of credit notes.
 *
 * Ledger (one clinic per subscription; amounts are monthly equivalents, VAT-exclusive):
 *   Jan 10  A new 299                      Jan 20  B new 499
 *   Feb 05  A expansion 299 → 499          Feb 15  B churn 499 → 0
 *   Mar 03  B reactivation 0 → 499         Mar 12  A contraction 499 → 249.17 (yearly clinic plan)
 * Hand-computed:
 *   Jan: MRR 798, paying 2, ARPA 399, new 798, net new 798
 *   Feb: MRR 499, paying 1, expansion 200, churn 499, net new −299, logo churn 1/2 = 0.5, revenue churn 499/798 = 0.6253
 *   Mar: MRR 748.17, paying 2, ARPA 374.09 (374.085 → half up), reactivation 499, contraction 249.83, net new 249.17
 */
let a: SeededContext;
let finance: PlatformSessionInfo;
const at = (iso: string) => new Date(`2026-${iso}T10:00:00.000Z`);

beforeAll(async () => {
  setLimitOverride('platform-signin', 10_000);
  await resetDb();
  a = await seedOrgBranchAdmin();
  const b = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Second Clinic', status: 'active' } });
  const plan = await prisma.plan.create({ data: { code: 'clinic', name: 'Clinic', name_ar: 'العيادة', price_monthly: '299.00', price_yearly: '2990.00', is_public: true, limits: {}, module_keys: [] } });
  const subA = await prisma.subscription.create({ data: { organization_id: a.organizationId, plan_id: plan.id, cycle: 'monthly', method: 'card', status: 'active' } });
  const subB = await prisma.subscription.create({ data: { organization_id: b.id, plan_id: plan.id, cycle: 'monthly', method: 'card', status: 'active' } });
  const move = (sub: { id: string; organization_id: string }, when: string, kind: 'new' | 'expansion' | 'contraction' | 'churn' | 'reactivation', before: string, after: string) =>
    prisma.revenueMovement.create({ data: { organization_id: sub.organization_id, subscription_id: sub.id, occurred_at: at(when), month: new Date(`2026-${when.slice(0, 2)}-01`), kind, plan_id: plan.id, mrr_before: before, mrr_after: after } });
  await move(subA, '01-10', 'new', '0', '299');
  await move(subB, '01-20', 'new', '0', '499');
  await move(subA, '02-05', 'expansion', '299', '499');
  await move(subB, '02-15', 'churn', '499', '0');
  await move(subB, '03-03', 'reactivation', '0', '499');
  await move(subA, '03-12', 'contraction', '499', '249.17');
  // Invoiced: Jan 299 + 499 paid, Feb a 100.00 credit note on the January invoice of A.
  const inv = (org: string, sub: string, subtotal: string, paid: string) =>
    prisma.platformInvoice.create({ data: { organization_id: org, subscription_id: sub, kind: 'subscription', status: 'paid', number: `PINV-2026-${subtotal}`, subtotal, vat_rate: '15', vat_amount: '0', total: subtotal, amount_paid: subtotal, paid_at: at(paid), issue_date: at(paid) } });
  const janA = await inv(a.organizationId, subA.id, '299', '01-10');
  await inv(b.id, subB.id, '499', '01-20');
  await prisma.platformCreditNote.create({ data: { organization_id: a.organizationId, invoice_id: janA.id, number: 'PCN-2026-00001', subtotal: '100', vat_amount: '0', total: '100', reason: 'Goodwill', created_at: at('02-02') } });
  // Trials: A converted in January (paid), B's trial ended in January unpaid (it subscribed only later, by first_paid_at below).
  await prisma.organizationStatusChange.create({ data: { organization_id: a.organizationId, from_status: 'trialing', to_status: 'active', reason: 'Subscription paid', created_at: at('01-10') } });
  await prisma.organizationStatusChange.create({ data: { organization_id: b.id, from_status: 'trialing', to_status: 'past_due', reason: 'Trial ended', cause: 'trial_ended', created_at: at('01-25') } });
  await prisma.subscription.update({ where: { id: subA.id }, data: { first_paid_at: at('01-10') } });
  finance = await platformSignIn(app, await createAdmin({ role: 'platform_finance' }));
});
afterAll(async () => {
  setLimitOverride('platform-signin', undefined);
  await disconnectDb();
});

describe('revenue figures', () => {
  it('matches the hand-computed months', async () => {
    const { months } = await report({ from: '2026-01', to: '2026-03' });
    expect(months.map((m) => m.month)).toEqual(['2026-01', '2026-02', '2026-03']);
    expect(months[0]).toMatchObject({ mrr: '798.00', arr: '9576.00', paying: 2, arpa: '399.00', new: '798.00', net_new: '798.00', logo_churn: null, invoiced: '798.00', trials_ended: 2, trials_converted: 1, trial_conversion: 0.5 });
    expect(months[1]).toMatchObject({ mrr: '499.00', paying: 1, expansion: '200.00', churn: '499.00', net_new: '-299.00', logo_churn: 0.5, revenue_churn: 0.6253, invoiced: '-100.00' });
    expect(months[2]).toMatchObject({ mrr: '748.17', paying: 2, arpa: '374.09', reactivation: '499.00', contraction: '249.83', net_new: '249.17' });
  });

  it('reconciles: each month end MRR = previous MRR + net new', async () => {
    const { months } = await report({ from: '2026-01', to: '2026-03' });
    for (let i = 1; i < months.length; i += 1) expect(Number(months[i].mrr)).toBeCloseTo(Number(months[i - 1].mrr) + Number(months[i].net_new), 2);
  });

  it('answers the console with the months, MRR by plan and a formula-guarded CSV', async () => {
    const res = await request(app).get(`${PLATFORM_API}/revenue?from=2026-01&to=2026-03`).set(platformBearer(finance.token));
    expect(res.status).toBe(200);
    expect(res.body.data.months).toHaveLength(3);
    expect(res.body.data.by_plan[0]).toMatchObject({ plan: { code: 'clinic' }, paying: 2 });
    const csv = await request(app).get(`${PLATFORM_API}/revenue/export?from=2026-01&to=2026-03`).set(platformBearer(finance.token));
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.text).toContain('2026-02');
  });
});
