import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { parseDate } from '../../src/shared/time';
import { dayFromToday, seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

interface Line { line_kind: string; total: string; patient_share: string; insurer_share: string; patient_tax: string; insurer_tax: string }
interface Invoice {
  id: string; status: string; file_type: string; coverage_expired: boolean; vat_exempt_reason: string; subtotal: string; tax_amount: string; total: string; patient_total: string; insurer_total: string;
  patient_balance: string; insurer_balance: string; insurance_company: { id: string } | null; warnings: string[]; items: Line[];
}

/**
 * 022 US4 (MVP v1.17 §12 rules 15-16): the coverage snapshot taken on the encounter day and the patient / insurer split
 * of every line, with tax per share and the citizen exemption.
 */
describe('billing: coverage split', () => {
  let ctx: CycleContext;
  let companyId: string;
  let seq = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const record = (patientId: string, body: Record<string, unknown>) => request(app).put(`/api/v1/patients/${patientId}/coverage`).set(bearer(ctx.ownerToken)).send(body);
  const read = async (id: string) => (await request(app).get(`/api/v1/invoices/${id}`).set(bearer(ctx.accountant.token))).body.data as Invoice;
  const patient = async (extra: Record<string, unknown> = {}) => {
    seq += 1;
    return (
      await prisma.patient.create({
        data: { branch_id: ctx.branchId, patient_number: `P-COV-${seq}`, first_name: 'Cov', last_name: `P${seq}`, phone: `+9665000053${String(seq).padStart(2, '0')}`, nationality: 'EG', ...extra },
      })
    ).id;
  };
  const draft = async (patient_id: string, items: Record<string, unknown>[]) => {
    const res = await post(ctx.accountant.token, 'invoices', { patient_id, items });
    expect(res.status).toBe(201);
    return res.body.data as Invoice;
  };
  const insurance = (extra: Record<string, unknown> = {}) => ({
    file_type: 'insurance', insurance_company_id: companyId, card_expiry: '2099-01-01', copay_pct: 20, medication_copay_pct: 50,
    // 037 (MVP v1.33 §7 rule 13): an insurance file needs the patient's ID number and type.
    national_id: '1000000099', national_id_type: 'national_id',
    ...extra,
  });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    companyId = (await prisma.insuranceCompany.create({ data: { organization_id: ctx.organizationId, name: 'Bupa Test' } })).id;
  });
  afterAll(disconnectDb);

  it('cash: the patient pays everything, VAT charged to the patient', async () => {
    const inv = await draft(await patient(), [{ description: 'Filling', unit_price: 100 }]);
    expect(inv).toMatchObject({ file_type: 'cash', subtotal: '100.00', tax_amount: '15.00', total: '115.00', patient_total: '115.00', insurer_total: '0.00', insurer_balance: '0.00' });
  });

  it('discount file: the discount comes off the patient share before tax', async () => {
    const id = await patient();
    expect((await record(id, { file_type: 'discount', discount_pct: 20 })).status).toBe(200);
    const inv = await draft(id, [{ description: 'Filling', unit_price: 100 }]);
    expect(inv.items[0]).toMatchObject({ total: '100.00', patient_share: '80.00', insurer_share: '0.00', patient_tax: '12.00' });
    expect(inv).toMatchObject({ file_type: 'discount', subtotal: '100.00', tax_amount: '12.00', total: '92.00', patient_total: '92.00', insurer_total: '0.00' });
  });

  it('insurance: the insurer carries its percentage, tax per share, the medication co-pay applies to medication lines', async () => {
    const id = await patient();
    expect((await record(id, insurance())).status).toBe(200);
    const inv = await draft(id, [{ description: 'Crown', unit_price: 100 }, { description: 'Antibiotic', unit_price: 100, line_kind: 'medication' }]);
    expect(inv.items[0]).toMatchObject({ patient_share: '20.00', insurer_share: '80.00', patient_tax: '3.00', insurer_tax: '12.00' });
    expect(inv.items[1]).toMatchObject({ line_kind: 'medication', patient_share: '50.00', insurer_share: '50.00', patient_tax: '7.50', insurer_tax: '7.50' });
    expect(inv).toMatchObject({
      file_type: 'insurance', insurance_company: { id: companyId }, subtotal: '200.00', tax_amount: '30.00', total: '230.00', patient_total: '80.50', insurer_total: '149.50',
      patient_balance: '80.50', insurer_balance: '149.50', coverage_expired: false,
    });
  });

  it('gives the rounding cent to the patient (insurer part rounded down)', async () => {
    const id = await patient();
    await record(id, insurance({ copay_pct: 33.33 }));
    const inv = await draft(id, [{ description: 'Odd', unit_price: '0.05' }]);
    expect(inv.items[0].insurer_share).toBe('0.03');
    expect(inv.items[0].patient_share).toBe('0.02');
  });

  it('an expired card is billed as cash and the draft warns', async () => {
    const id = await patient();
    await record(id, insurance({ card_expiry: dayFromToday(-1) }));
    const inv = await draft(id, [{ description: 'Filling', unit_price: 100 }]);
    expect(inv).toMatchObject({ coverage_expired: true, patient_total: '115.00', insurer_total: '0.00' });
    expect(inv.warnings).toContain('billing.card_expired');
  });

  describe('citizen VAT exemption', () => {
    it('a citizen of the branch country pays no VAT when the organisation exempts citizens', async () => {
      const inv = await draft(await patient({ nationality: 'SA' }), [{ description: 'Filling', unit_price: 100 }]);
      expect(inv).toMatchObject({ vat_exempt_reason: 'citizen', tax_amount: '0.00', total: '100.00' });
      expect(inv.warnings).not.toContain('billing.no_nationality');
    });

    it('a foreigner pays VAT, and so does a citizen when the exemption is off', async () => {
      expect((await draft(await patient({ nationality: 'EG' }), [{ description: 'Filling', unit_price: 100 }])).total).toBe('115.00');
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { vat_exempt_citizens: false } });
      expect((await draft(await patient({ nationality: 'SA' }), [{ description: 'Filling', unit_price: 100 }])).total).toBe('115.00');
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { vat_exempt_citizens: true } });
    });

    it('a missing nationality means VAT is charged, with a warning on the draft', async () => {
      const inv = await draft(await patient({ nationality: null }), [{ description: 'Filling', unit_price: 100 }]);
      expect(inv).toMatchObject({ vat_exempt_reason: 'none', total: '115.00' });
      expect(inv.warnings).toContain('billing.no_nationality');
    });

    it('a VAT-exempt line carries no tax for anyone', async () => {
      const service = await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Exempt service', default_price: 100, vat_exempt: true } });
      const inv = await draft(await patient(), [{ service_id: service.id }, { description: 'Taxed', unit_price: 100 }]);
      expect(inv.items.map((i) => i.patient_tax)).toEqual(['0.00', '15.00']);
    });
  });

  describe('the snapshot', () => {
    it('is the coverage in force on the encounter day, not the current one', async () => {
      const id = await patient();
      const visit = await startVisit(app, ctx.doctor.token, { patient_id: id, chief_complaint: 'Old visit' });
      await prisma.encounter.update({ where: { id: visit.id }, data: { encounter_date: parseDate(dayFromToday(-10)) } });
      await prisma.patientCoverage.create({
        data: {
          patient_id: id, file_type: 'insurance', insurance_company_id: companyId, card_expiry: parseDate('2099-01-01'), copay_pct: 20, valid_from: parseDate(dayFromToday(-30)),
          valid_to: parseDate(dayFromToday(-5)), is_current: false, recorded_by: ctx.userId,
        },
      });
      await prisma.patientCoverage.create({
        data: { patient_id: id, file_type: 'discount', discount_pct: 50, valid_from: parseDate(dayFromToday(-5)), is_current: true, recorded_by: ctx.userId },
      });
      await post(ctx.doctor.token, `encounters/${visit.id}/procedures`, { name: 'Filling', unit_price: '100' });
      const done = await post(ctx.doctor.token, `encounters/${visit.id}/complete`);
      const inv = await read(done.body.data.invoice_id);
      expect(inv).toMatchObject({ file_type: 'insurance', insurance_company: { id: companyId } });
      expect(inv.items[0]).toMatchObject({ patient_share: '20.00', insurer_share: '80.00' });
    });

    it('stays as it was after issue when the coverage changes; a draft takes the new coverage on refresh', async () => {
      const id = await patient();
      const first = await draft(id, [{ description: 'Filling', unit_price: 100 }]);
      const second = await draft(id, [{ description: 'Filling', unit_price: 100 }]);
      await post(ctx.accountant.token, `invoices/${second.id}/issue`);

      await record(id, insurance());
      expect(await read(second.id)).toMatchObject({ file_type: 'cash', patient_total: '115.00', insurer_total: '0.00' });
      expect((await post(ctx.accountant.token, `invoices/${second.id}/refresh`)).status).toBe(409);
      expect(await read(first.id)).toMatchObject({ file_type: 'cash' });

      // The draft is refreshed by hand on a manual invoice: it re-reads today's coverage.
      const refreshed = await post(ctx.accountant.token, `invoices/${first.id}/refresh`);
      expect(refreshed.status).toBe(200);
      expect(refreshed.body.data).toMatchObject({ file_type: 'insurance', patient_total: '23.00', insurer_total: '92.00', insurer_balance: '92.00' });
    });
  });
});
