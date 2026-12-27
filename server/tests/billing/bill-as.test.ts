import request from 'supertest';
import { putFresh } from '../setup/fresh-put';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { createAppointment, seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

interface InvoiceBody { id: string; status: string; bill_as: string; file_type: string; insurance_company: { id: string } | null; insurer_total: string; patient_total: string }

/**
 * 052 (MVP v1.50 §12 rule 16; §21 Billing 25, 31): the route an invoice is billed by (`bill_as`). `coverage` applies the patient's
 * coverage on the invoice's day (rule 16 as before), `cash` bills them as cash whatever is on file. Every draft path keeps the stored
 * route — a refresh, a re-completion after a reopen, *Close visit* — and only the desk changes it, on a draft (`PUT /invoices/:id`,
 * Invoices Create, audited by the middleware with the header before and after); an issued invoice is never switched. Billing maths is
 * unchanged: the switch only takes the snapshot again.
 */
describe('billing: the route of an invoice (bill_as)', () => {
  let ctx: CycleContext;
  let companyId: string;
  let seq = 0;
  let slot = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const put = (token: string, id: string, body: Record<string, unknown>) => putFresh(app, `/api/v1/invoices/${id}`, token, body);
  const invoiceOf = async (id: string) => (await request(app).get(`/api/v1/invoices/${id}`).set(bearer(ctx.accountant.token))).body.data as InvoiceBody;
  const nextStart = () => `${String(7 + Math.floor(slot / 4)).padStart(2, '0')}:${String((slot++ % 4) * 15).padStart(2, '0')}`;

  /** A new patient with an insurance card valid until 2030 (copay 20 %). */
  const insuredPatient = async () => {
    seq += 1;
    const patient = await prisma.patient.create({
      data: {
        branch_id: ctx.branchId, patient_number: `P-BA-${seq}`, first_name: 'Route', last_name: `Patient${seq}`, phone: `+9665000523${String(seq).padStart(2, '0')}`,
        national_id: `22000${String(seq).padStart(5, '0')}`, national_id_type: 'iqama',
      },
    });
    await prisma.patientCoverage.create({
      data: {
        patient_id: patient.id, file_type: 'insurance', insurance_company_id: companyId, card_expiry: new Date(Date.UTC(2030, 0, 1)), copay_pct: 20, is_current: true,
        valid_from: new Date(Date.UTC(2020, 0, 1)), recorded_by: ctx.userId,
      },
    });
    return patient.id;
  };

  /** An open visit of the fixture doctor for an insured patient with one 100 filling. */
  const insuredVisit = async () => {
    const patientId = await insuredPatient();
    const apt = await createAppointment(ctx, { status: 'checked_in', patientId, startTime: nextStart() });
    const visit = await startVisit(app, ctx.doctor.token, { appointment_id: apt.id, chief_complaint: 'Pain' });
    expect((await post(ctx.doctor.token, `encounters/${visit.id}/procedures`, { name: 'Filling', unit_price: '100.00' })).status).toBe(201);
    return { id: visit.id, patientId };
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    companyId = (await prisma.insuranceCompany.create({ data: { organization_id: ctx.organizationId, name: 'Route Insurance' } })).id;
  });
  afterAll(disconnectDb);

  it('the automatic draft of *Close visit*, a manual draft and a plan draft are billed by the coverage (the default)', async () => {
    const v = await insuredVisit();
    const done = await post(ctx.doctor.token, `encounters/${v.id}/complete`);
    expect(await invoiceOf(done.body.data.invoice_id)).toMatchObject({ bill_as: 'coverage', file_type: 'insurance', insurance_company: { id: companyId } });
    const manual = await post(ctx.receptionist.token, 'invoices', { patient_id: v.patientId, items: [{ description: 'Gel', unit_price: 20 }] });
    expect(manual.body.data).toMatchObject({ bill_as: 'coverage', file_type: 'insurance' });
  });

  it('a refresh keeps a cash bill cash (the coverage is not applied again)', async () => {
    const v = await insuredVisit();
    const sent = await post(ctx.doctor.token, `encounters/${v.id}/bill`, { bill_as: 'cash' });
    const id = sent.body.data.invoice.id as string;
    const refreshed = await post(ctx.accountant.token, `invoices/${id}/refresh`);
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.data).toMatchObject({ bill_as: 'cash', file_type: 'cash', insurance_company: null, insurer_total: '0.00' });
  });

  it('a re-completion after an Owner reopen refreshes the draft with its route kept', async () => {
    const v = await insuredVisit();
    const sent = await post(ctx.doctor.token, `encounters/${v.id}/bill`, { bill_as: 'cash' });
    const id = sent.body.data.invoice.id as string;
    expect((await post(ctx.doctor.token, `encounters/${v.id}/complete`)).status).toBe(200);
    expect((await post(ctx.ownerToken, `encounters/${v.id}/reopen`, { reason: 'Reopened for the test' })).status).toBe(200);
    expect((await post(ctx.doctor.token, `encounters/${v.id}/procedures`, { name: 'Polish', unit_price: '30.00' })).status).toBe(201);
    const again = await post(ctx.doctor.token, `encounters/${v.id}/complete`);
    expect(again.body.data.invoice_id).toBe(id);
    expect(await invoiceOf(id)).toMatchObject({ bill_as: 'cash', file_type: 'cash', insurer_total: '0.00' });
  });

  it('the desk switches a draft cash ↔ coverage (PUT, Invoices Create); audited as an update of the invoice', async () => {
    const v = await insuredVisit();
    const done = await post(ctx.doctor.token, `encounters/${v.id}/complete`);
    const id = done.body.data.invoice_id as string;
    const insured = await invoiceOf(id);
    expect(insured.insurer_total).not.toBe('0.00');

    const cash = await put(ctx.receptionist.token, id, { bill_as: 'cash' });
    expect(cash.status).toBe(200);
    expect(cash.body.data).toMatchObject({ bill_as: 'cash', file_type: 'cash', insurance_company: null, insurer_total: '0.00' });
    const entry = await waitForAudit({ entity_type: 'invoice', entity_id: id, action: 'update', user_id: ctx.receptionist.id });
    expect(entry.changes).toMatchObject({ bill_as: { before: 'coverage', after: 'cash' } });

    const back = await put(ctx.receptionist.token, id, { bill_as: 'coverage' });
    expect(back.body.data).toMatchObject({ bill_as: 'coverage', file_type: 'insurance', insurer_total: insured.insurer_total, patient_total: insured.patient_total });
  });

  it('allows the responsible doctor to switch their draft, rejects invalid routes, and never switches an issued invoice', async () => {
    const v = await insuredVisit();
    const done = await post(ctx.doctor.token, `encounters/${v.id}/complete`);
    const id = done.body.data.invoice_id as string;
    expect((await put(ctx.doctor.token, id, { bill_as: 'cash' })).status).toBe(200);
    expect((await put(ctx.receptionist.token, id, { bill_as: 'coverage' })).status).toBe(200);
    expect((await put(ctx.receptionist.token, id, { bill_as: 'insurance' })).status).toBe(422);
    expect((await put(ctx.receptionist.token, id, { bill_as: null })).status).toBe(422);
    expect((await post(ctx.receptionist.token, `invoices/${id}/issue`)).status).toBe(200);
    const issued = await put(ctx.receptionist.token, id, { bill_as: 'cash' });
    expect(issued.status).toBe(409);
    expect(issued.body.message).toBe(msg('billing.invoice_not_draft'));
    expect((await invoiceOf(id)).bill_as).toBe('coverage');
  });

  it('a plan draft is switched the same way', async () => {
    const patientId = await insuredPatient();
    const serviceId = (await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Route plan service', duration: 30, default_price: 300 } })).id;
    const plan = await post(ctx.ownerToken, 'treatment-plans', { patient_id: patientId, title: 'Crown plan' });
    const phase = await post(ctx.ownerToken, `treatment-plans/${plan.body.data.id}/phases`, { name: 'Phase 1' });
    await post(ctx.ownerToken, `treatment-phases/${phase.body.data.id}/procedures`, { service_id: serviceId, name: 'Crown', estimated_price: 300 });
    await post(ctx.ownerToken, `treatment-plans/${plan.body.data.id}/present`);
    expect((await post(ctx.ownerToken, `treatment-plans/${plan.body.data.id}/accept`, { acknowledgment_method: 'verbal' })).status).toBe(200);
    const planInvoice = await post(ctx.accountant.token, `treatment-plans/${plan.body.data.id}/invoices`, { scope: 'plan' });
    expect(planInvoice.body.data).toMatchObject({ bill_as: 'coverage', file_type: 'insurance' });
    const cash = await put(ctx.accountant.token, planInvoice.body.data.id, { bill_as: 'cash' });
    expect(cash.body.data).toMatchObject({ bill_as: 'cash', file_type: 'cash', insurer_total: '0.00', patient_total: '345.00' });
  });
});
