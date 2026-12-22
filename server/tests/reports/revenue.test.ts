import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';
import { billingWrites, fixClock, newPatient, realClock } from './fixtures';

interface Figures {
  billed: string;
  vat: string;
  credit_notes: string;
  net_billed: string;
  collected_patients: string;
  collected_insurers: string | null;
  collected: string;
  collection_ratio: number | null;
}
interface Row extends Figures {
  period: string;
  from: string;
  to: string;
}
interface Revenue {
  generated_at: string;
  scope: string;
  currency: string;
  filters: { from: string; to: string; group_by: string; branch_id: string | null; provider_id: string | null };
  comparison: { from: string; to: string } | null;
  totals: Figures;
  previous: Figures | null;
  rows: Row[];
  by_method: { methods: { method: string; received: string; refunded: string; net: string }[]; insurers: string | null; total: string };
}

const ZERO: Figures = {
  billed: '0.00', vat: '0.00', credit_notes: '0.00', net_billed: '0.00', collected_patients: '0.00', collected_insurers: '0.00', collected: '0.00', collection_ratio: null,
};

/**
 * 025 US2 (FR-008–FR-010, FR-014, FR-033; MVP v1.20 §15 rules 4–5; §21 Reporting #4–#6, #11): billed by the local day of
 * issue (cancelled invoices left out, a zero-total invoice adding 0), credit notes and refunds in the period they were
 * written, insurer payments whole on their payment date, VAT, the collection ratio, the comparison period, every bucket
 * of the grouping, the branch and provider filters, payment methods adding up to *Collected*, and the 10-minute cache.
 *
 * The month (VAT 15 %): I1 2 000 → 2 300.00 on 3 Sep; I2 200 → 230.00 issued 00:30 local on 10 Sep (still 9 Sep in UTC);
 * I3 460.00 on 15 Sep, cancelled later; I4 0.00 on 15 Sep; I5 115.00 at North on 20 Sep; I7 115.00 insured (patient 23,
 * insurer 92) on 18 Sep; I6 345.00 on 20 Aug. Credit notes: 45.00 on I6 on 5 Sep, 115.00 on I1 on 25 Sep. Payments: 500
 * cash 4 Sep and 300 card 12 Sep on I1 (100 of the cash refunded on 2 Oct), 230 other 11 Sep on I2, 115 cash 21 Sep on I5
 * (North), 345 bank transfer 25 Aug on I6. The insurer pays 1 000 on 18 Sep, 50 of it allocated to I7.
 */
describe('GET /reports/revenue', () => {
  let ctx: CycleContext;
  let northId: string;
  const get = (token: string, query: string) => request(app).get(`/api/v1/reports/revenue?${query}`).set(bearer(token));
  const read = async (query: string, token = ctx.ownerToken) => {
    const res = await get(token, query);
    expect(res.status).toBe(200);
    return res.body.data as Revenue;
  };
  const SEPTEMBER = 'from=2026-09-01&to=2026-09-30';

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    fixClock('2026-10-08', '10:00');
    northId = (await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'North', code: 'NRT' } })).id;
    const companyId = (await prisma.insuranceCompany.create({ data: { organization_id: ctx.organizationId, name: 'Revenue Insurer' } })).id;
    const billing = billingWrites(app, ctx.ownerToken);
    const patient = async (branchId = ctx.branchId) => (await newPatient({ branchId })).id;

    const i1 = await billing.issued(await patient(), [{ description: 'Implant', unit_price: 2000 }], '2026-09-03');
    const i2 = await billing.issued(await patient(), [{ description: 'Filling', unit_price: 200 }], '2026-09-10', '00:30');
    const i3 = await billing.issued(await patient(), [{ description: 'Veneer', unit_price: 400 }], '2026-09-15');
    await billing.cancel(i3);
    await billing.issued(await patient(), [{ description: 'Free follow-up', unit_price: 0 }], '2026-09-15');
    const i5 = await billing.issued(await patient(northId), [{ description: 'Scaling', unit_price: 100 }], '2026-09-20');
    const i6 = await billing.issued(await patient(), [{ description: 'Crown', unit_price: 300 }], '2026-08-20');
    const insured = await patient();
    await billing.coverage(insured, { file_type: 'insurance', insurance_company_id: companyId, copay_pct: 20 });
    const i7 = await billing.issued(insured, [{ description: 'Root canal', unit_price: 100 }], '2026-09-18');

    const cash = await billing.pay(i1, '500.00', 'cash', '2026-09-04');
    await billing.pay(i1, '300.00', 'card', '2026-09-12');
    await billing.refund(cash, '100.00', '2026-10-02');
    await billing.pay(i6, '345.00', 'bank_transfer', '2026-08-25');
    await billing.pay(i2, '230.00', 'other', '2026-09-11');
    await billing.pay(i5, '115.00', 'cash', '2026-09-21');
    await billing.credit(i6, { patient_amount: '45.00' }, '2026-09-05');
    await billing.credit(i1, { patient_amount: '115.00' }, '2026-09-25');
    await billing.insurerPay(companyId, '1000.00', '2026-09-18', [{ invoice_id: i7, amount: '50.00' }]);
  });
  afterAll(async () => {
    realClock();
    await disconnectDb();
  });

  it('answers the month: billed by issue day, credit notes, net billed, VAT, collected and the ratio (scenario 1)', async () => {
    const data = await read(SEPTEMBER);
    expect(data).toMatchObject({ scope: 'all', currency: 'SAR', filters: { from: '2026-09-01', to: '2026-09-30', group_by: 'day', branch_id: null, provider_id: null } });
    expect(data.totals).toEqual({
      billed: '2760.00', vat: '360.00', credit_notes: '160.00', net_billed: '2600.00',
      collected_patients: '1145.00', collected_insurers: '1000.00', collected: '2145.00', collection_ratio: 0.825,
    });
  });

  it('compares a whole month with the previous whole month (rule 4)', async () => {
    const data = await read(SEPTEMBER);
    expect(data.comparison).toEqual({ from: '2026-08-01', to: '2026-08-31' });
    expect(data.previous).toEqual({
      billed: '345.00', vat: '45.00', credit_notes: '0.00', net_billed: '345.00',
      collected_patients: '345.00', collected_insurers: '0.00', collected: '345.00', collection_ratio: 1,
    });
  });

  it('lists every day with the local day of issue (§21 Reporting #11); the rows add up to the totals', async () => {
    const data = await read(SEPTEMBER);
    expect(data.rows).toHaveLength(30);
    expect(data.rows[0]).toMatchObject({ period: '2026-09-01', from: '2026-09-01', to: '2026-09-01' });
    const day = (d: string) => data.rows.find((r) => r.period === d)!;
    expect(day('2026-09-03')).toMatchObject({ billed: '2300.00', vat: '300.00', collection_ratio: 0 });
    // Issued 00:30 local on 10 September (21:30 UTC on the 9th): the 10th.
    expect(day('2026-09-09')).toEqual({ period: '2026-09-09', from: '2026-09-09', to: '2026-09-09', ...ZERO });
    expect(day('2026-09-10')).toMatchObject({ billed: '230.00', vat: '30.00' });
    // The cancelled invoice is left out (§21 Reporting #4); the zero-total one adds 0.
    expect(day('2026-09-15')).toMatchObject({ billed: '0.00', vat: '0.00' });
    // A credit note of an August invoice reduces September (§21 Reporting #5).
    expect(day('2026-09-05')).toMatchObject({ credit_notes: '45.00', net_billed: '-45.00', collection_ratio: null });
    // The insurer payment counts whole on its day, though only 50 of it was allocated (§21 Reporting #6).
    expect(day('2026-09-18')).toMatchObject({ billed: '115.00', collected_insurers: '1000.00', collected: '1000.00', collection_ratio: 8.6957 });
    const sum = (key: 'billed' | 'vat' | 'credit_notes' | 'collected_patients' | 'collected') =>
      (data.rows.reduce((total, r) => total + Math.round(Number(r[key]) * 100), 0) / 100).toFixed(2);
    expect(sum('billed')).toBe(data.totals.billed);
    expect(sum('vat')).toBe(data.totals.vat);
    expect(sum('credit_notes')).toBe(data.totals.credit_notes);
    expect(sum('collected_patients')).toBe(data.totals.collected_patients);
    expect(sum('collected')).toBe(data.totals.collected);
  });

  it('groups by the clinic\'s weeks and by month, every bucket listed and clipped to the period (scenario 3)', async () => {
    const weeks = await read(`${SEPTEMBER}&group_by=week`);
    expect(weeks.filters.group_by).toBe('week');
    // Owner decision 2026-12-22: the clinic's weeks start on Saturday, so September opens in the week from 29 August and
    // the 5 September credit, the 12 September payment and the 18 September insurer payment each sit one week later than
    // they did under Sunday weeks. The month's own totals are unchanged: 2760.00 billed, 160.00 credit notes, 1145.00
    // collected from patients, 1000.00 from insurers.
    expect(weeks.rows.map((r) => [r.period, r.from, r.to])).toEqual([
      ['2026-08-29', '2026-09-01', '2026-09-04'],
      ['2026-09-05', '2026-09-05', '2026-09-11'],
      ['2026-09-12', '2026-09-12', '2026-09-18'],
      ['2026-09-19', '2026-09-19', '2026-09-25'],
      ['2026-09-26', '2026-09-26', '2026-09-30'],
    ]);
    expect(weeks.rows.map((r) => [r.billed, r.credit_notes, r.collected_patients, r.collected_insurers])).toEqual([
      ['2300.00', '0.00', '500.00', '0.00'],
      ['230.00', '45.00', '230.00', '0.00'],
      ['115.00', '0.00', '300.00', '1000.00'],
      ['115.00', '115.00', '115.00', '0.00'],
      ['0.00', '0.00', '0.00', '0.00'],
    ]);
    const month = await read(`${SEPTEMBER}&group_by=month`);
    expect(month.rows).toEqual([{ period: '2026-09-01', from: '2026-09-01', to: '2026-09-30', ...month.totals }]);

    // A longer period groups by month by default; year-to-date compares with the same days a year earlier.
    const year = await read('from=2026-01-01&to=2026-10-08');
    expect(year.filters.group_by).toBe('month');
    expect(year.rows.map((r) => r.period)).toEqual(['01', '02', '03', '04', '05', '06', '07', '08', '09', '10'].map((m) => `2026-${m}-01`));
    expect(year.rows[9]).toMatchObject({ from: '2026-10-01', to: '2026-10-08' });
    expect(year.comparison).toEqual({ from: '2025-01-01', to: '2025-10-08' });
  });

  it('compares month-to-date with the same days of the previous month (scenario 2); a later refund reduces its own period', async () => {
    const data = await read('from=2026-10-01&to=2026-10-08');
    expect(data.comparison).toEqual({ from: '2026-09-01', to: '2026-09-08' });
    expect(data.totals).toEqual({
      billed: '0.00', vat: '0.00', credit_notes: '0.00', net_billed: '0.00',
      collected_patients: '-100.00', collected_insurers: '0.00', collected: '-100.00', collection_ratio: null,
    });
    expect(data.previous).toEqual({
      billed: '2300.00', vat: '300.00', credit_notes: '45.00', net_billed: '2255.00',
      collected_patients: '500.00', collected_insurers: '0.00', collected: '500.00', collection_ratio: 0.2217,
    });
    expect(data.by_method.methods.find((m) => m.method === 'cash')).toEqual({ method: 'cash', received: '0.00', refunded: '100.00', net: '-100.00' });
  });

  it('compares a custom range with the equally long range just before it', async () => {
    const data = await read('from=2026-09-10&to=2026-09-19');
    expect(data.comparison).toEqual({ from: '2026-08-31', to: '2026-09-09' });
    expect(data.totals).toMatchObject({ billed: '345.00', vat: '45.00', net_billed: '345.00', collected_patients: '530.00', collected_insurers: '1000.00', collected: '1530.00', collection_ratio: 4.4348 });
    expect(data.previous).toMatchObject({ billed: '2300.00', credit_notes: '45.00', net_billed: '2255.00', collected_patients: '500.00', collection_ratio: 0.2217 });
  });

  it('splits collected by payment method plus the insurance companies, adding up to Collected (scenario 6)', async () => {
    const data = await read(SEPTEMBER);
    expect(data.by_method).toEqual({
      methods: [
        { method: 'cash', received: '615.00', refunded: '0.00', net: '615.00' },
        { method: 'card', received: '300.00', refunded: '0.00', net: '300.00' },
        { method: 'bank_transfer', received: '0.00', refunded: '0.00', net: '0.00' },
        { method: 'other', received: '230.00', refunded: '0.00', net: '230.00' },
      ],
      insurers: '1000.00',
      total: '2145.00',
    });
    expect(data.by_method.total).toBe(data.totals.collected);
  });

  it('narrows to a branch: its invoices (and their money) and its insurer payments (rule 12)', async () => {
    const main = await read(`${SEPTEMBER}&branch_id=${ctx.branchId}`);
    expect(main.filters.branch_id).toBe(ctx.branchId);
    expect(main.totals).toEqual({
      billed: '2645.00', vat: '345.00', credit_notes: '160.00', net_billed: '2485.00',
      collected_patients: '1030.00', collected_insurers: '1000.00', collected: '2030.00', collection_ratio: 0.8169,
    });
    const north = await read(`${SEPTEMBER}&branch_id=${northId}`);
    expect(north.totals).toMatchObject({ billed: '115.00', net_billed: '115.00', collected_patients: '115.00', collected_insurers: '0.00', collected: '115.00', collection_ratio: 1 });
  });

  it('with a provider counts only attributed money and leaves the insurer figures out (rule 5)', async () => {
    const data = await read(`${SEPTEMBER}&provider_id=${ctx.doctor.id}`);
    expect(data.filters.provider_id).toBe(ctx.doctor.id);
    expect(data.totals).toEqual({ ...ZERO, collected_insurers: null });
    expect(data.previous).toEqual({ ...ZERO, collected_insurers: null });
    expect(data.rows.every((r) => r.collected_insurers === null)).toBe(true);
    expect(data.by_method.insurers).toBeNull();
    expect(data.by_method.total).toBe('0.00');
  });

  it('answers a future period with zeros and no ratio', async () => {
    const data = await read('from=2030-01-01&to=2030-01-31');
    expect(data.totals).toEqual(ZERO);
    expect(data.rows).toHaveLength(31);
    expect(data.rows.every((r) => r.billed === '0.00' && r.collection_ratio === null)).toBe(true);
  });

  it('lets the accountant read it; refuses the receptionist (403) and an anonymous caller (401)', async () => {
    const finance = await read(SEPTEMBER, ctx.accountant.token);
    expect(finance.scope).toBe('financial');
    expect(finance.totals.collected).toBe('2145.00');
    expect((await get(ctx.receptionist.token, SEPTEMBER)).status).toBe(403);
    expect((await request(app).get(`/api/v1/reports/revenue?${SEPTEMBER}`)).status).toBe(401);
  });

  it('caches an answer per scope and filter set; fresh=true recomputes and replaces it (FR-033)', async () => {
    const first = await read('from=2026-09-02&to=2026-09-29');
    expect((await read('from=2026-09-02&to=2026-09-29')).generated_at).toBe(first.generated_at);
    // Another filter set, another scope: their own answers.
    expect((await read('from=2026-09-02&to=2026-09-29&group_by=week')).generated_at).not.toBe(first.generated_at);
    expect((await read('from=2026-09-02&to=2026-09-29', ctx.accountant.token)).generated_at).not.toBe(first.generated_at);
    const fresh = await read('from=2026-09-02&to=2026-09-29&fresh=true');
    expect(fresh.generated_at).not.toBe(first.generated_at);
    expect((await read('from=2026-09-02&to=2026-09-29')).generated_at).toBe(fresh.generated_at);
  });
});
