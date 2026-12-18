import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { parseDate } from '../../src/shared/time';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';
import { billingWrites, fixClock, newPatient, patientName, realClock } from './fixtures';

type Buckets = Record<'not_due' | 'd1_30' | 'd31_60' | 'd61_90' | 'over_90', string>;

interface Item {
  patient: { id: string; patient_number: string; name: string; name_ar: string | null; phone: string };
  invoices: number;
  outstanding: string;
  buckets: Buckets;
  oldest_due_date: string | null;
  last_payment_date: string | null;
  credit_due: string;
}

interface Outstanding {
  generated_at: string;
  scope: string;
  currency: string;
  filters: { branch_id: string | null; min_balance: string };
  items: Item[];
  total: number;
  skip: number;
  take: number;
  totals: { patients: number; outstanding: string; buckets: Buckets };
  below_minimum: { patients: number; amount: string };
  credit_due: { patients: number; amount: string };
  insurers_owe: string;
}

const ZERO_BUCKETS: Buckets = { not_due: '0.00', d1_30: '0.00', d31_60: '0.00', d61_90: '0.00', over_90: '0.00' };

/**
 * 025 US3 (FR-016–FR-017; MVP v1.20 §15 rule 11, definitions *Patient outstanding*, *Age bucket*; §21 Reporting #8, #9):
 * who owes the clinic money as it stands on the organisation's today (8 October 2026 on the reports' clock) — patients
 * with a positive patient balance on issued, part-paid or overdue invoices, largest first (then the oldest due date, then
 * the patient number), aged by days past each invoice's due date, with the totals of the whole filtered list, the
 * patients left out by the minimum, credits due counted apart (never netted), and what the insurers owe.
 *
 * The data (VAT 0): P1 owes 1 200 due 5 July (95 days → over 90) and paid another invoice on 1 August; P7 (North) 500 due
 * 1 October; P8 and P9 300 each due 28 September (a tie → patient number); P2 300 due in 5 days (not yet due); P4 150 due
 * 25 August + 100 due 30 July with a credit due of 30 on a third invoice (§21 Reporting #8); P3 80 due 20 September; P5
 * owes only through the insurer (400 — §21 Reporting #9); P6 has only a credit due of 50; a draft and a cancelled
 * invoice owe nothing.
 */
describe('GET /reports/outstanding', () => {
  let ctx: CycleContext;
  let northId: string;
  const ids = {} as Record<string, string>;
  const numbers = {} as Record<string, string>;
  const get = (token: string, query = '') => request(app).get(`/api/v1/reports/outstanding${query ? `?${query}` : ''}`).set(bearer(token));
  const read = async (query = '', token = ctx.ownerToken) => {
    const res = await get(token, query);
    expect(res.status).toBe(200);
    return res.body.data as Outstanding;
  };
  const order = (data: Outstanding) => data.items.map((item) => item.patient.id);

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    fixClock('2026-10-08', '10:00');
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { vat_rate: 0 } });
    northId = (await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'North', code: 'NRT' } })).id;
    const companyId = (await prisma.insuranceCompany.create({ data: { organization_id: ctx.organizationId, name: 'Outstanding Insurer' } })).id;
    const billing = billingWrites(app, ctx.ownerToken);
    const due = (invoiceId: string, day: string) => prisma.invoice.update({ where: { id: invoiceId }, data: { due_date: parseDate(day) } });
    const patient = async (key: string, branchId = ctx.branchId) => {
      const p = await newPatient({ branchId, firstName: 'Owing', lastName: key });
      ids[key] = p.id;
      numbers[key] = p.patient_number;
      return p.id;
    };

    // P1: 1 200 due 95 days ago; another invoice paid in full on 1 August (its last payment).
    const p1 = await patient('P1');
    await due(await billing.issued(p1, [{ description: 'Implant', unit_price: 1200 }]), '2026-07-05');
    const paid = await billing.issued(p1, [{ description: 'Scaling', unit_price: 100 }]);
    await billing.pay(paid, '100.00', 'cash', '2026-08-01');
    // P2: 300 due in five days.
    const p2 = await patient('P2');
    await due(await billing.issued(p2, [{ description: 'Crown', unit_price: 300 }]), '2026-10-13');
    // P3: 80 due 18 days ago.
    const p3 = await patient('P3');
    await due(await billing.issued(p3, [{ description: 'Filling', unit_price: 80 }]), '2026-09-20');
    // P4: two debts (44 and 70 days past due) and a credit due of 30 on a third invoice — never netted (#8).
    const p4 = await patient('P4');
    const p4a = await billing.issued(p4, [{ description: 'Bridge', unit_price: 200 }]);
    await billing.pay(p4a, '50.00', 'card', '2026-09-10');
    await due(p4a, '2026-08-25');
    await due(await billing.issued(p4, [{ description: 'Veneer', unit_price: 100 }]), '2026-07-30');
    const p4credit = await billing.issued(p4, [{ description: 'Whitening', unit_price: 100 }]);
    await billing.pay(p4credit, '100.00', 'cash', '2026-09-01');
    await billing.credit(p4credit, { patient_amount: '30.00' });
    // P5: insured with no co-payment — only the insurer owes (#9).
    const p5 = await patient('P5');
    await billing.coverage(p5, { file_type: 'insurance', insurance_company_id: companyId, copay_pct: 0 });
    await billing.issued(p5, [{ description: 'Root canal', unit_price: 400 }]);
    // P6: paid in full and credited 50 — a credit due only.
    const p6 = await patient('P6');
    const p6invoice = await billing.issued(p6, [{ description: 'Filling', unit_price: 100 }]);
    await billing.pay(p6invoice, '100.00', 'cash', '2026-09-02');
    await billing.credit(p6invoice, { patient_amount: '50.00' });
    // P7 (North): 500 due a week ago.
    const p7 = await patient('P7', northId);
    await due(await billing.issued(p7, [{ description: 'Implant', unit_price: 500 }]), '2026-10-01');
    // P8 and P9: 300 each due 28 September — a tie broken by the patient number.
    const p8 = await patient('P8');
    await due(await billing.issued(p8, [{ description: 'Crown', unit_price: 300 }]), '2026-09-28');
    const p9 = await patient('P9');
    await due(await billing.issued(p9, [{ description: 'Crown', unit_price: 300 }]), '2026-09-28');
    // Owing nothing: a draft and a cancelled invoice.
    const quiet = await patient('Quiet');
    await billing.draft(quiet, [{ description: 'Draft only', unit_price: 900 }]);
    const cancelled = await billing.issued(quiet, [{ description: 'Mistake', unit_price: 700 }]);
    await billing.cancel(cancelled);
  });
  afterAll(async () => {
    realClock();
    await disconnectDb();
  });

  it('lists who owes, largest first, ties by the oldest due date then the patient number (scenario 1)', async () => {
    const data = await read();
    expect(data).toMatchObject({ scope: 'all', currency: 'SAR', filters: { branch_id: null, min_balance: '0.01' }, total: 7, skip: 0, take: 20 });
    expect(order(data)).toEqual([ids.P1, ids.P7, ids.P8, ids.P9, ids.P2, ids.P4, ids.P3]);
    expect(numbers.P8 < numbers.P9).toBe(true);
    expect(data.items.map((item) => item.outstanding)).toEqual(['1200.00', '500.00', '300.00', '300.00', '300.00', '250.00', '80.00']);
  });

  it('ages each debt by its due date against the organisation\'s today (95 days → over 90, due in 5 days → not yet due)', async () => {
    const data = await read();
    const item = (key: string) => data.items.find((i) => i.patient.id === ids[key])!;
    expect(item('P1')).toEqual({
      patient: { id: ids.P1, patient_number: numbers.P1, name: patientName({ first_name: 'Owing', last_name: 'P1' }), name_ar: null, phone: expect.any(String) },
      invoices: 1,
      outstanding: '1200.00',
      buckets: { ...ZERO_BUCKETS, over_90: '1200.00' },
      oldest_due_date: '2026-07-05',
      last_payment_date: '2026-08-01',
      credit_due: '0.00',
    });
    expect(item('P2')).toMatchObject({ buckets: { ...ZERO_BUCKETS, not_due: '300.00' }, oldest_due_date: '2026-10-13', last_payment_date: null });
    expect(item('P3').buckets).toEqual({ ...ZERO_BUCKETS, d1_30: '80.00' });
    expect(item('P7').buckets).toEqual({ ...ZERO_BUCKETS, d1_30: '500.00' });
    // Two debts in two buckets; the oldest due date; the latest payment; the credit due shown apart (#8).
    expect(item('P4')).toMatchObject({
      invoices: 2, outstanding: '250.00', buckets: { ...ZERO_BUCKETS, d31_60: '150.00', d61_90: '100.00' },
      oldest_due_date: '2026-07-30', last_payment_date: '2026-09-10', credit_due: '30.00',
    });
  });

  it('totals every bucket over the whole filtered list, not only the page; credits due and insurers apart (scenarios 1, 3, 4)', async () => {
    const data = await read('take=2');
    expect(data.items).toHaveLength(2);
    expect(data.totals).toEqual({
      patients: 7, outstanding: '2930.00',
      buckets: { not_due: '300.00', d1_30: '1180.00', d31_60: '150.00', d61_90: '100.00', over_90: '1200.00' },
    });
    expect(data.below_minimum).toEqual({ patients: 0, amount: '0.00' });
    // The insurer-only patient and the credit-only patient are not listed (#9).
    const everyone = order(await read('take=100'));
    expect(everyone).toHaveLength(7);
    expect(everyone).not.toContain(ids.P5);
    expect(everyone).not.toContain(ids.P6);
    expect(everyone).not.toContain(ids.Quiet);
    expect(data.credit_due).toEqual({ patients: 2, amount: '80.00' });
    expect(data.insurers_owe).toBe('400.00');
  });

  it('leaves out patients below the minimum and counts them (scenario 2)', async () => {
    const data = await read('min_balance=100');
    expect(data.filters.min_balance).toBe('100.00');
    expect(data.total).toBe(6);
    expect(order(data)).not.toContain(ids.P3);
    expect(data.totals).toMatchObject({ patients: 6, outstanding: '2850.00', buckets: { not_due: '300.00', d1_30: '1100.00', d31_60: '150.00', d61_90: '100.00', over_90: '1200.00' } });
    expect(data.below_minimum).toEqual({ patients: 1, amount: '80.00' });
    // The minimum is inclusive.
    expect((await read('min_balance=80')).total).toBe(7);
  });

  it('pages the list in its order', async () => {
    const page = await read('skip=2&take=2');
    expect(page).toMatchObject({ total: 7, skip: 2, take: 2 });
    expect(order(page)).toEqual([ids.P8, ids.P9]);
    expect(order(await read('skip=6&take=2'))).toEqual([ids.P3]);
  });

  it('narrows to a branch: its invoices only (rule 12)', async () => {
    const north = await read(`branch_id=${northId}`);
    expect(north.filters.branch_id).toBe(northId);
    expect(order(north)).toEqual([ids.P7]);
    expect(north.totals).toMatchObject({ patients: 1, outstanding: '500.00' });
    expect(north.credit_due).toEqual({ patients: 0, amount: '0.00' });
    expect(north.insurers_owe).toBe('0.00');
    const main = await read(`branch_id=${ctx.branchId}`);
    expect(main.total).toBe(6);
    expect(main.insurers_owe).toBe('400.00');
  });

  it('is the accountant\'s and the owner\'s: the doctor, the receptionist and anonymous callers are refused', async () => {
    const finance = await read('', ctx.accountant.token);
    expect(finance.scope).toBe('financial');
    expect(finance.total).toBe(7);
    // The doctor's summary scope has no outstanding list (rule 3, §21 Reporting #13).
    expect((await get(ctx.doctor.token)).status).toBe(403);
    expect((await get(ctx.receptionist.token)).status).toBe(403);
    expect((await request(app).get('/api/v1/reports/outstanding')).status).toBe(401);
  });

  it('refuses a foreign branch (404) and a malformed minimum (422)', async () => {
    const foreign = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Elsewhere', email: 'else-out@test.clinic', phone: '+966500000778' } });
    const branch = await prisma.branch.create({ data: { organization_id: foreign.id, name: 'Far', code: 'FAR' } });
    expect((await get(ctx.ownerToken, `branch_id=${branch.id}`)).status).toBe(404);
    expect((await get(ctx.ownerToken, 'min_balance=-1')).status).toBe(422);
    expect((await get(ctx.ownerToken, 'min_balance=abc')).status).toBe(422);
    expect((await get(ctx.ownerToken, 'take=500')).status).toBe(422);
  });

  it('caches an answer per filter set; fresh=true recomputes it (FR-033)', async () => {
    const first = await read('min_balance=50');
    expect((await read('min_balance=50')).generated_at).toBe(first.generated_at);
    expect((await read('min_balance=50&skip=1')).generated_at).not.toBe(first.generated_at);
    const fresh = await read('min_balance=50&fresh=true');
    expect(fresh.generated_at).not.toBe(first.generated_at);
  });
});
