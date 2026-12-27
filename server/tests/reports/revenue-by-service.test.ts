import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { putFresh } from '../setup/fresh-put';
import { seedCycleContext, today, type CycleContext } from '../cycle/fixtures';
import { billedVisit, billingWrites, http, newPatient } from './fixtures';

interface ServiceRow {
  key: string;
  kind: 'service' | 'category' | 'consultation' | 'description';
  service?: { id: string; name: string; name_ar: string | null };
  category?: { id: string; name: string; name_ar: string | null } | null;
  visit_category?: string;
  description?: string;
  quantity: number;
  amount: string;
  share: number | null;
}
interface ByService {
  group: string;
  rows: ServiceRow[];
  subtotal: string;
  invoice_discounts: string;
  vat: string;
  credit_notes: string;
  net_billed: string;
}

const cents = (value: string | { toString(): string }) => Math.round(Number(value.toString()) * 100);

/**
 * 025 US2 scenario 5 (FR-013; MVP v1.20 §15 rule 7; SC-003): revenue by service and by category over the lines of the
 * period's billed invoices — the services' current names in both languages, consultations by visit category, lines
 * without a service by their description, quantity, amount before VAT and invoice discounts (patient + insurer shares)
 * and share; with a discount file, an insurance file, an invoice-level discount and a credit note the reconciling rows
 * make `subtotal + invoice_discounts + vat + credit_notes = net_billed` exactly.
 */
describe('GET /reports/revenue/by-service', () => {
  let ctx: CycleContext;
  let period: string;
  let filling: string;
  let scaling: string;
  let restorative: string;

  const get = (token: string, query = '') => request(app).get(`/api/v1/reports/revenue/by-service?${period}${query}`).set(bearer(token));
  const read = async (query = '', token = ctx.ownerToken) => {
    const res = await get(token, query);
    expect(res.status).toBe(200);
    return res.body.data as ByService;
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    period = `from=${today()}&to=${today()}`;
    // Visits carry a consultation line: 100 for a new consultation, 50 for a follow-up.
    // (Visits start as doctor walk-ins; payment before the waiting room — 039, MVP v1.37 §8 rule 22 — is not under test.)
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { default_new_consultation_fee: 100, default_follow_up_fee: 50, checkin_payment_required: false } });
    restorative = (await prisma.serviceCategory.create({ data: { organization_id: ctx.organizationId, name: 'Restorative', name_ar: 'ترميمي' } })).id;
    filling = (
      await prisma.service.create({
        data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, category_id: restorative, name: 'Composite filling', name_ar: 'حشوة تجميلية', default_price: 100 },
      })
    ).id;
    scaling = (await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Scaling', name_ar: 'تنظيف', default_price: 80 } })).id;
    const billing = billingWrites(app, ctx.ownerToken);
    const api = http(app);

    // Two visits of one patient with Dr A: a new consultation, then a follow-up — each with a filling.
    const regular = (await newPatient({ branchId: ctx.branchId })).id;
    const procedure = { service_id: filling, name: 'Composite filling', unit_price: '100.00' };
    await billedVisit(app, ctx, { doctorToken: ctx.doctor.token, patientId: regular, procedure });
    await billedVisit(app, ctx, { doctorToken: ctx.doctor.token, patientId: regular, procedure });

    // A discount file (10 %): two scalings and a night guard (a line without a service).
    const discounted = (await newPatient({ branchId: ctx.branchId })).id;
    await billing.coverage(discounted, { file_type: 'discount', discount_pct: 10 });
    await billing.issued(discounted, [{ service_id: scaling, unit_price: 80, quantity: 2 }, { description: 'Night guard', unit_price: 600 }]);

    // An insurance file (20 % co-payment): a filling shared between the patient and the insurer.
    const insured = (await newPatient({ branchId: ctx.branchId })).id;
    const companyId = (await prisma.insuranceCompany.create({ data: { organization_id: ctx.organizationId, name: 'Service Insurer' } })).id;
    await billing.coverage(insured, { file_type: 'insurance', insurance_company_id: companyId, copay_pct: 20 });
    await billing.issued(insured, [{ service_id: filling, unit_price: 100 }]);

    // A cash invoice with a 30.00 invoice-level discount, credited 23.00.
    const cash = (await newPatient({ branchId: ctx.branchId })).id;
    const draft = await billing.draft(cash, [{ service_id: filling, unit_price: 100 }, { service_id: scaling, unit_price: 80 }]);
    expect((await putFresh(app, `/api/v1/invoices/${draft}`, ctx.ownerToken, { discount_amount: 30, discount_type: 'fixed' })).status).toBe(200);
    await billing.issue(draft);
    await billing.credit(draft, { patient_amount: '23.00' });

    // The services' names change afterwards: the report shows the current names.
    await prisma.service.update({ where: { id: filling }, data: { name: 'Composite filling (resin)', name_ar: 'حشوة راتنج' } });
  });
  afterAll(disconnectDb);

  /** Σ (patient_share + insurer_share) of the billed lines of one service, read from the database. */
  const sharesOf = async (serviceId: string) => {
    const items = await prisma.invoiceItem.findMany({ where: { service_id: serviceId, invoice: { status: { not: 'cancelled' } } } });
    return { quantity: items.reduce((n, i) => n + i.quantity, 0), amount: (items.reduce((s, i) => s + cents(i.patient_share) + cents(i.insurer_share), 0) / 100).toFixed(2) };
  };

  it('answers per service with the current bilingual name and category, consultations by visit category, other lines by description', async () => {
    const data = await read();
    expect(data.group).toBe('service');
    const byKey = new Map(data.rows.map((r) => [r.key, r]));
    expect(byKey.get(`svc:${filling}`)).toMatchObject({
      kind: 'service', service: { id: filling, name: 'Composite filling (resin)', name_ar: 'حشوة راتنج' },
      category: { id: restorative, name: 'Restorative', name_ar: 'ترميمي' }, quantity: 4, amount: '400.00',
    });
    expect(byKey.get(`svc:${scaling}`)).toMatchObject({ kind: 'service', service: { name: 'Scaling' }, category: null, ...(await sharesOf(scaling)) });
    expect(byKey.get('cat:new_consultation')).toMatchObject({ kind: 'consultation', visit_category: 'new_consultation', quantity: 1, amount: '100.00' });
    expect(byKey.get('cat:follow_up')).toMatchObject({ kind: 'consultation', visit_category: 'follow_up', quantity: 1, amount: '50.00' });
    const guard = await prisma.invoiceItem.findFirstOrThrow({ where: { description: 'Night guard' } });
    expect(byKey.get('desc:Night guard')).toMatchObject({
      kind: 'description', description: 'Night guard', quantity: 1, amount: ((cents(guard.patient_share) + cents(guard.insurer_share)) / 100).toFixed(2),
    });
    expect(data.rows).toHaveLength(5);
    // Largest first; each share is its part of the subtotal.
    expect(data.rows.map((r) => cents(r.amount))).toEqual([...data.rows.map((r) => cents(r.amount))].sort((a, b) => b - a));
    for (const row of data.rows) expect(row.share).toBe(Math.round((cents(row.amount) * 10_000) / cents(data.subtotal)) / 10_000);
  });

  it('reconciles to net billed with the invoice discounts, VAT and credit notes rows (signed)', async () => {
    const data = await read();
    const invoices = await prisma.invoice.findMany({ where: { organization_id: ctx.organizationId, status: { notIn: ['draft', 'cancelled'] } } });
    const total = invoices.reduce((s, i) => s + cents(i.total), 0);
    const tax = invoices.reduce((s, i) => s + cents(i.tax_amount), 0);
    expect(cents(data.subtotal)).toBe(data.rows.reduce((s, r) => s + cents(r.amount), 0));
    expect(data.invoice_discounts).toBe('-30.00');
    expect(cents(data.vat)).toBe(tax);
    expect(data.credit_notes).toBe('-23.00');
    expect(cents(data.net_billed)).toBe(total - 2300);
    expect(cents(data.subtotal) + cents(data.invoice_discounts) + cents(data.vat) + cents(data.credit_notes)).toBe(cents(data.net_billed));

    const revenue = (await request(app).get(`/api/v1/reports/revenue?${period}`).set(bearer(ctx.ownerToken))).body.data;
    expect(revenue.totals.net_billed).toBe(data.net_billed);
    expect(revenue.totals.vat).toBe(data.vat);
  });

  it('groups by category: one row per category (uncategorised as null), consultations and descriptions apart', async () => {
    const data = await read('&group=category');
    expect(data.group).toBe('category');
    const categories = data.rows.filter((r) => r.kind === 'category');
    expect(categories.find((r) => r.category?.id === restorative)).toMatchObject({ key: `category:${restorative}`, quantity: 4, amount: '400.00' });
    expect(categories.find((r) => r.category === null)).toMatchObject({ key: 'category:none', ...(await sharesOf(scaling)) });
    expect(data.rows.filter((r) => r.kind === 'consultation')).toHaveLength(2);
    expect(data.rows.filter((r) => r.kind === 'description')).toHaveLength(1);
    expect(data.subtotal).toBe((await read()).subtotal);
  });

  it('narrows to a provider\'s attributed invoices; a doctor sees their own; refuses another provider and a bad group', async () => {
    const own = await read(`&provider_id=${ctx.doctor.id}`);
    expect(own.rows.map((r) => r.key).sort()).toEqual(['cat:follow_up', 'cat:new_consultation', `svc:${filling}`].sort());
    expect(own.invoice_discounts).toBe('0.00');
    expect(own.credit_notes).toBe('0.00');
    expect(cents(own.subtotal) + cents(own.invoice_discounts) + cents(own.vat) + cents(own.credit_notes)).toBe(cents(own.net_billed));
    expect(await read('', ctx.doctor.token)).toEqual(expect.objectContaining({ rows: own.rows, net_billed: own.net_billed }));
    expect((await get(ctx.doctor.token, `&provider_id=${ctx.otherDoctor.id}`)).status).toBe(403);
    expect((await get(ctx.ownerToken, '&group=room')).status).toBe(422);
  });
});
