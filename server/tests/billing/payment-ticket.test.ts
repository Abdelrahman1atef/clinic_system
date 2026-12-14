import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

interface Ticket {
  kind: 'payment' | 'refund';
  organization: { name: string; tax_id: string | null; license_number: string | null };
  currency: string;
  visit: { ticket_number: number | null; room: string | null };
  doctor: { id: string; name: string; license_number: string | null } | null;
  patient: { name: string; patient_number: string };
  payment: { payment_number: string; method: string; amount: string; reference_number: string | null; collected_date: string; collected_time: string; back_dated: boolean };
  received_by: { id: string; name: string };
  invoice: { id: string; invoice_number: string | null; check_in: boolean };
  breakdown: {
    total: string;
    discount: { type: string; value: string } | null;
    file_discount: { pct: string } | null;
    insurer: { amount: string } | null;
    patient_share: string;
  };
  standing: { paid_so_far: string; remaining: string };
  qr: { text: string; test: boolean } | null;
}

/**
 * v1.63.12 (MVP §12 rule 46, §21 Billing 58-63): the data of the 80 mm collection ticket - the figures are the invoice's own stored ones, *Paid so far* and *Remaining*
 * are worked out from the rows up to the payment (a reprint never changes), a refund prints the same ticket, a reader limited to their own collections gets only theirs.
 */
describe('billing: the collection ticket of a payment (§12 rule 46)', () => {
  let ctx: CycleContext;
  let patientId: string;
  let invoiceId: string;
  let first: { id: string; payment_number: string };
  let seq = 0;

  const get = (token: string, url: string) => request(app).get(`/api/v1/${url}`).set(bearer(token));
  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const ticket = async (token: string, paymentId: string): Promise<{ status: number; body: { data: Ticket } }> => (await get(token, `payments/${paymentId}/ticket`)) as never;
  const pay = async (token: string, invoice: string, amount: string, method = 'cash', reference?: string) => {
    const res = await post(token, `invoices/${invoice}/payments`, { amount, payment_method: method, ...(reference ? { reference_number: reference } : {}) });
    expect(res.status).toBe(201);
    return res.body.data as { id: string; payment_number: string };
  };
  const billedVisit = async (patient: string, name: string, price: string) => {
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: patient, chief_complaint: 'Pain' });
    expect((await post(ctx.doctor.token, `encounters/${visit.id}/procedures`, { name, unit_price: price })).status).toBe(201);
    const done = await post(ctx.doctor.token, `encounters/${visit.id}/complete`);
    expect(done.status).toBe(200);
    const id = done.body.data.invoice_id as string;
    expect((await post(ctx.accountant.token, `invoices/${id}/issue`)).status).toBe(200);
    return id;
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    seq += 1;
    patientId = (await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-TKT-${seq}`, first_name: 'Tick', last_name: 'Patient', phone: '+966500009411' } })).id;
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { license_number: 'LIC-DR-7' } });
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { tax_id: '300000000000003', license_number: 'CL-LIC-9' } });
    invoiceId = await billedVisit(patientId, 'Filling', '100.00'); // 115.00 with VAT
    first = await pay(ctx.accountant.token, invoiceId, '50.00', 'card', 'REF-77');
  });
  afterAll(disconnectDb);

  it('carries the letterhead, the doctor with their licence, the patient, who took the money, the method and amount, and where the account stands', async () => {
    const res = await ticket(ctx.accountant.token, first.id);
    expect(res.status).toBe(200);
    const t = res.body.data;
    expect(t.kind).toBe('payment');
    expect(t.organization).toMatchObject({ tax_id: '300000000000003', license_number: 'CL-LIC-9' });
    expect(t.doctor).toMatchObject({ id: ctx.doctor.id, license_number: 'LIC-DR-7' });
    expect(t.patient).toMatchObject({ name: 'Tick Patient', patient_number: 'P-TKT-1' });
    expect(t.received_by.id).toBe(ctx.accountant.id);
    expect(t.payment).toMatchObject({ payment_number: first.payment_number, method: 'card', amount: '50.00', reference_number: 'REF-77', back_dated: false });
    expect(t.payment.collected_time).toMatch(/^\d{2}:\d{2}$/);
    expect(t.invoice).toMatchObject({ id: invoiceId, check_in: false });
    expect(t.breakdown).toMatchObject({ total: '115.00', patient_share: '115.00', discount: null, file_discount: null, insurer: null });
    expect(t.standing).toEqual({ paid_so_far: '50.00', remaining: '65.00' });
    // no e-invoicing on this clinic: no QR, and none invented
    expect(t.qr).toBeNull();
    // never the patient's phone, national ID or date of birth
    expect(JSON.stringify(res.body)).not.toMatch(/9665000094|national_id|date_of_birth|phone/);
  });

  it('a reprint is identical: later payments and a credit note do not change what the account stood at', async () => {
    const second = await pay(ctx.accountant.token, invoiceId, '30.00');
    const before = (await ticket(ctx.accountant.token, first.id)).body.data;
    expect(before.standing).toEqual({ paid_so_far: '50.00', remaining: '65.00' });
    const later = (await ticket(ctx.accountant.token, second.id)).body.data;
    expect(later.standing).toEqual({ paid_so_far: '80.00', remaining: '35.00' });
    // a refund of part of the first payment: the refund's own ticket reads net of it; the first one still reads as it did
    const refund = await post(ctx.accountant.token, `payments/${first.id}/refund`, { amount: '10.00', refund_kind: 'payment_error', reason: 'Receipt entered in error' });
    expect(refund.status).toBe(201);
    const refundTicket = (await ticket(ctx.accountant.token, refund.body.data.id as string)).body.data;
    expect(refundTicket.kind).toBe('refund');
    expect(refundTicket.payment.amount).toBe('10.00');
    expect(refundTicket.standing).toEqual({ paid_so_far: '70.00', remaining: '45.00' });
    expect((await ticket(ctx.accountant.token, first.id)).body.data.standing).toEqual({ paid_so_far: '50.00', remaining: '65.00' });
  });

  it('shows the discount, the company discount and the insurer share each on their own line, and leaves a zero line out', async () => {
    const id = await billedVisit(patientId, 'Crown', '200.00');
    await prisma.invoice.update({ where: { id }, data: { discount_amount: '10.000', discount_type: 'fixed', file_type: 'discount', discount_pct: '5.00', insurer_total: '20.000' } });
    const paid = await pay(ctx.accountant.token, id, '20.00');
    const t = (await ticket(ctx.accountant.token, paid.id)).body.data;
    expect(t.breakdown.discount).toEqual({ type: 'fixed', value: '10.00' });
    expect(t.breakdown.file_discount).toMatchObject({ pct: '5.00' });
    expect(t.breakdown.insurer).toMatchObject({ amount: '20.00' });
  });

  it('shows the QR of the invoice when it has one (a Phase 1 invoice keeps its basic QR on itself)', async () => {
    await prisma.invoice.update({ where: { id: invoiceId }, data: { einvoice_mode: 'phase1', einvoice_qr: 'QRTEXT-PHASE1' } });
    const t = (await ticket(ctx.accountant.token, first.id)).body.data;
    expect(t.qr).toEqual({ text: 'QRTEXT-PHASE1', test: false });
  });

  it('a reader limited to their own collections gets their own tickets and not another cashier\'s (404); a doctor has no ticket', async () => {
    const mine = await pay(ctx.receptionist.token, invoiceId, '5.00');
    expect((await ticket(ctx.receptionist.token, mine.id)).status).toBe(200);
    expect((await ticket(ctx.receptionist.token, first.id)).status).toBe(404);
    expect((await ticket(ctx.accountant.token, mine.id)).status).toBe(200);
    expect((await ticket(ctx.doctor.token, first.id)).status).toBe(404);
    expect((await ticket(ctx.accountant.token, '00000000-0000-4000-8000-000000000000')).status).toBe(404);
  });
});
