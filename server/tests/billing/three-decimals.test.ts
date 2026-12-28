import request from 'supertest';
import { putFresh } from '../setup/fresh-put';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';
import { currencyKey, invalidatePrefix } from '../../src/shared/cache';

interface Item { patient_share: string; insurer_share: string; patient_tax: string; insurer_tax: string; unit_price: string; total: string }
interface Invoice {
  id: string; status: string; subtotal: string; tax_amount: string; total: string; patient_total: string; insurer_total: string;
  patient_paid: string; patient_balance: string; insurer_balance: string; credit_patient: string; items: Item[];
}

/**
 * 045 (MVP v1.43 §12 rule 36; audit 2026-10-25 FIN-04): a Kuwaiti clinic bills in fils — three decimals stored, computed
 * (shares and taxes half-up to 0.001), answered and validated — while a Saudi clinic keeps two decimals exactly as before.
 */
describe('billing: three-decimal currencies (§12 rule 36)', () => {
  let ctx: CycleContext;
  let companyId: string;
  let seq = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const read = async (id: string) => (await request(app).get(`/api/v1/invoices/${id}`).set(bearer(ctx.accountant.token))).body.data as Invoice;
  const patient = async () => {
    seq += 1;
    return (
      await prisma.patient.create({
        data: { branch_id: ctx.branchId, patient_number: `P-KWD-${seq}`, first_name: 'Fils', last_name: `P${seq}`, phone: `+9655000071${String(seq).padStart(2, '0')}`, nationality: 'EG' },
      })
    ).id;
  };
  const insured = async () => {
    const id = await patient();
    const res = await request(app).put(`/api/v1/patients/${id}/coverage`).set(bearer(ctx.ownerToken)).send({
      file_type: 'insurance', insurance_company_id: companyId, card_expiry: '2099-01-01', copay_pct: 20, national_id: '2900000001', national_id_type: 'national_id',
    });
    expect(res.status).toBe(200);
    return id;
  };
  const useCurrency = async (currency: string, vat_rate: number) => {
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { currency, vat_rate } });
    // Written straight to the database: drop the cached currency code as a real currency change does.
    await invalidatePrefix(currencyKey(ctx.organizationId));
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    companyId = (await prisma.insuranceCompany.create({ data: { organization_id: ctx.organizationId, name: 'Fils Insurer' } })).id;
  });
  afterAll(disconnectDb);

  describe('a KWD clinic', () => {
    beforeAll(() => useCurrency('KWD', 5));

    it('prices a service at 12.345 and refuses a fourth decimal', async () => {
      const ok = await post(ctx.ownerToken, 'services', { name: 'Scaling KWD', default_price: '12.345' });
      expect(ok.status).toBe(201);
      expect(ok.body.data.default_price).toBe('12.345');
      const refused = await post(ctx.ownerToken, 'services', { name: 'Too precise', default_price: '12.3456' });
      expect(refused.status).toBe(422);
      expect((refused.body.error as { field: string }[]).map((e) => e.field)).toContain('default_price');
    });

    it('splits, taxes and totals an invoice to the fils', async () => {
      const inv = (await post(ctx.accountant.token, 'invoices', { patient_id: await insured(), items: [{ description: 'Crown', unit_price: '12.345' }] })).body.data as Invoice;
      // 20 % co-pay: patient 2.469, insurer 9.876; 5 % tax half-up per share: 0.123 and 0.494.
      expect(inv.items[0]).toMatchObject({ unit_price: '12.345', patient_share: '2.469', insurer_share: '9.876', patient_tax: '0.123', insurer_tax: '0.494' });
      expect(inv).toMatchObject({ subtotal: '12.345', tax_amount: '0.617', total: '12.962', patient_total: '2.592', insurer_total: '10.370' });
    });

    it('takes a 1.125 payment, refunds 0.005 and credits 1.155 — balances exact to the fils', async () => {
      const draft = (await post(ctx.accountant.token, 'invoices', { patient_id: await patient(), items: [{ description: 'Filling', unit_price: '10.000' }] })).body.data as Invoice;
      expect((await post(ctx.accountant.token, `invoices/${draft.id}/issue`)).status).toBe(200);
      // 10.000 + 5 % = 10.500 for the patient.
      const paid = await post(ctx.accountant.token, `invoices/${draft.id}/payments`, { amount: '1.125', payment_method: 'cash' });
      expect(paid.status).toBe(201);
      expect(paid.body.data).toMatchObject({ amount: '1.125', invoice: { patient_balance: '9.375' } });
      const refund = await post(ctx.accountant.token, `payments/${paid.body.data.id}/refund`, { amount: '0.005', refund_kind: 'payment_error', reason: 'Receipt entered in error' });
      expect(refund.status).toBe(201);
      expect(refund.body.data).toMatchObject({ amount: '0.005', invoice: { patient_balance: '9.380' } });
      const credit = await post(ctx.accountant.token, `invoices/${draft.id}/credit-notes`, { reason: 'Correction', patient_amount: '1.155' });
      expect(credit.status).toBe(201);
      // 1.155 gross at 5 %: tax 0.055.
      expect(credit.body.data).toMatchObject({ patient_amount: '1.155', patient_tax: '0.055', invoice: { patient_balance: '8.225' } });
      expect(await read(draft.id)).toMatchObject({ patient_paid: '1.120', credit_patient: '1.155', patient_balance: '8.225' });
      const tooPrecise = await post(ctx.accountant.token, `invoices/${draft.id}/payments`, { amount: '1.0005', payment_method: 'cash' });
      expect(tooPrecise.status).toBe(422);
    });

    it('takes a fils fixed discount, but a percentage discount keeps two decimals', async () => {
      const draft = (await post(ctx.accountant.token, 'invoices', { patient_id: await patient(), items: [{ description: 'Scaling', unit_price: '20.000' }] })).body.data as Invoice;
      const put = (body: Record<string, unknown>) => putFresh(app, `/api/v1/invoices/${draft.id}`, ctx.accountant.token, body);
      // 20.000 less 1.125 = 18.875; its 5 % tax 0.944 (the 1.000 of the undiscounted share, scaled).
      expect((await put({ discount_type: 'fixed', discount_amount: '1.125' })).body.data).toMatchObject({ discount_amount: '1.125', patient_total: '19.819' });
      const refused = await put({ discount_type: 'percentage', discount_amount: '12.345' });
      expect(refused.status).toBe(422);
      expect((refused.body.error as { field: string }[]).map((e) => e.field)).toContain('discount_amount');
      // 12.5 % of 20.000 = 2.500 off; 17.500 + 5 % = 18.375.
      expect((await put({ discount_type: 'percentage', discount_amount: '12.5' })).body.data).toMatchObject({ discount_type: 'percentage', patient_total: '18.375' });
    });

    it('answers billing settings and fees in three decimals', async () => {
      const res = await request(app).put('/api/v1/billing-settings').set(bearer(ctx.ownerToken)).send({ default_new_consultation_fee: '7.250' });
      expect(res.status).toBe(200);
      expect(res.body.data.default_new_consultation_fee).toBe('7.250');
    });
  });

  describe('a SAR clinic', () => {
    beforeAll(() => useCurrency('SAR', 15));

    it('keeps two decimals and refuses a third', async () => {
      const ok = await post(ctx.ownerToken, 'services', { name: 'Scaling SAR', default_price: '12.34' });
      expect(ok.status).toBe(201);
      expect(ok.body.data.default_price).toBe('12.34');
      const refused = await post(ctx.ownerToken, 'services', { name: 'Three decimals', default_price: '12.345' });
      expect(refused.status).toBe(422);
      const inv = (await post(ctx.accountant.token, 'invoices', { patient_id: await insured(), items: [{ description: 'Crown', unit_price: '100' }] })).body.data as Invoice;
      expect(inv).toMatchObject({ subtotal: '100.00', tax_amount: '15.00', total: '115.00', patient_total: '23.00', insurer_total: '92.00' });
    });
  });
});
