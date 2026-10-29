import app from '../../src/app';
import request from 'supertest';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { currencyKey, invalidatePrefix } from '../../src/shared/cache';
import { seedCycleContext, today, type CycleContext } from '../cycle/fixtures';
import { billingWrites, fixClock, newPatient, readCsv, realClock } from './fixtures';

/**
 * 045 (MVP v1.43 §12 rule 36): a Kuwaiti clinic's reports — revenue, outstanding (its minimum too) and their CSV files — answer
 * in fils, three decimals, like its invoices. The day (VAT 0): an invoice of 12.345 paid 1.125 in cash.
 */
describe('reports: three-decimal currencies (§12 rule 36)', () => {
  let ctx: CycleContext;
  let period: string;
  const get = (url: string) => request(app).get(`/api/v1/${url}`).set(bearer(ctx.ownerToken));

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    const day = today();
    period = `from=${day}&to=${day}`;
    fixClock(day, '10:00');
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { currency: 'KWD', vat_rate: 0 } });
    // Written straight to the database: drop the cached currency code as a real currency change does.
    await invalidatePrefix(currencyKey(ctx.organizationId));
    const billing = billingWrites(app, ctx.ownerToken);
    const patient = await newPatient({ branchId: ctx.branchId, firstName: 'Fils', lastName: 'Patient' });
    const invoiceId = await billing.issued(patient.id, [{ description: 'Crown', unit_price: '12.345' }]);
    await billing.pay(invoiceId, '1.125', 'cash');
  });
  afterAll(async () => {
    realClock();
    await disconnectDb();
  });

  it('revenue: billed and collected to the fils', async () => {
    const res = await get(`reports/revenue?${period}`);
    expect(res.status).toBe(200);
    expect(res.body.data.totals).toMatchObject({ billed: '12.345', vat: '0.000', net_billed: '12.345', collected_patients: '1.125', collected: '1.125' });
  });

  it('outstanding: the balance, its age bucket and a fils minimum', async () => {
    const res = await get('reports/outstanding');
    expect(res.status).toBe(200);
    expect(res.body.data.totals).toMatchObject({ patients: 1, outstanding: '11.220' });
    expect(res.body.data.items[0]).toMatchObject({ outstanding: '11.220', credit_due: '0.000' });
    const minimum = await get('reports/outstanding?min_balance=11.221');
    expect(minimum.status).toBe(200);
    expect(minimum.body.data).toMatchObject({ filters: { min_balance: '11.221' }, items: [], below_minimum: { patients: 1, amount: '11.220' } });
    expect((await get('reports/outstanding?min_balance=0.0005')).status).toBeGreaterThanOrEqual(400);
  });

  it('CSV: amounts written with three decimals', async () => {
    const file = await readCsv(app, ctx.ownerToken, `reports/revenue?${period}&format=csv`);
    expect(file.status).toBe(200);
    expect(file.text).toContain('12.345');
    expect(file.text).toContain('1.125');
  });
});
