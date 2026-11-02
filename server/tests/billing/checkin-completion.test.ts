import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { createAppointment, seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

interface Line { line_kind: string; description: string; unit_price: string; procedure_id: string | null }

/**
 * 037 (MVP v1.33 §12 rule 29; owner decision D4): a visit whose appointment has a live check-in invoice never bills the
 * consultation again — not on completion, not on a re-completion, not on *Create invoice* — and counts that invoice as its own
 * for its billing state and *Visits to invoice*. A visit without one behaves as before.
 */
describe('billing: completion after a check-in invoice (rule 29)', () => {
  let ctx: CycleContext;
  let seq = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const get = (token: string, url: string) => request(app).get(`/api/v1/${url}`).set(bearer(token));
  const linesOf = async (invoiceId: string) => (await get(ctx.accountant.token, `invoices/${invoiceId}`)).body.data.items as Line[];

  const newPatient = async () => {
    seq += 1;
    return prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-CHC-${seq}`, first_name: 'Paid', last_name: `First${seq}`, phone: `+9665000082${String(seq).padStart(2, '0')}` },
    });
  };

  /** A checked-in appointment of today with the fixture doctor (new consultation 200), its check-in invoice and, when asked, paid. */
  const checkedIn = async (o: { pay?: boolean; invoice?: boolean } = {}) => {
    const patient = await newPatient();
    const apt = await createAppointment(ctx, { patientId: patient.id, status: 'checked_in' });
    if (o.invoice === false) return { apt, invoiceId: null as string | null };
    const created = await post(ctx.receptionist.token, `appointments/${apt.id}/invoice`);
    expect(created.status).toBe(201);
    const invoiceId = created.body.data.invoice.id as string;
    if (o.pay) {
      const issued = await post(ctx.receptionist.token, `invoices/${invoiceId}/issue`);
      expect(issued.status).toBe(200);
      const paid = await post(ctx.receptionist.token, `invoices/${invoiceId}/payments`, { amount: issued.body.data.patient_balance, payment_method: 'cash' });
      expect(paid.status).toBe(201);
    }
    return { apt, invoiceId };
  };

  const visitOf = async (appointmentId: string, procedures: Record<string, unknown>[] = []) => {
    const visit = await startVisit(app, ctx.doctor.token, { appointment_id: appointmentId, chief_complaint: 'Pain' });
    for (const p of procedures) expect((await post(ctx.doctor.token, `encounters/${visit.id}/procedures`, p)).status).toBe(201);
    return visit.id;
  };

  const complete = async (encounterId: string) => {
    const res = await post(ctx.doctor.token, `encounters/${encounterId}/complete`);
    expect(res.status).toBe(200);
    return res.body.data;
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 200, follow_up_fee: 0 } });
  });
  afterAll(disconnectDb);

  it('a paid check-in and nothing else to bill: no new invoice, no reason, billed as the check-in invoice', async () => {
    const { apt, invoiceId } = await checkedIn({ pay: true });
    const encounterId = await visitOf(apt.id);
    const done = await complete(encounterId);
    expect(done).toMatchObject({ invoice_id: invoiceId, no_charge_reason: null, billing_state: { state: 'invoiced', invoice_id: invoiceId, invoice_status: 'paid' } });
    expect(await prisma.invoice.count({ where: { encounter_id: encounterId } })).toBe(0);
    expect((await prisma.encounter.findUniqueOrThrow({ where: { id: encounterId } })).no_charge_reason).toBeNull();
  });

  it('a priced procedure is billed on the completion draft without the consultation', async () => {
    const { apt } = await checkedIn({ pay: true });
    const encounterId = await visitOf(apt.id, [{ name: 'Filling', unit_price: '300.00' }]);
    const done = await complete(encounterId);
    const lines = await linesOf(done.invoice_id);
    expect(lines.map((l) => [l.line_kind, l.description, l.unit_price])).toEqual([['procedure', 'Filling', '300.00']]);
  });

  it('a reopened visit completed again still leaves the consultation out', async () => {
    const { apt } = await checkedIn({ pay: true });
    const encounterId = await visitOf(apt.id, [{ name: 'Scaling', unit_price: '150.00' }]);
    const first = await complete(encounterId);
    expect((await post(ctx.ownerToken, `encounters/${encounterId}/reopen`, { reason: 'Reopened for the test' })).status).toBe(200);
    const again = await complete(encounterId);
    expect(again.invoice_id).toBe(first.invoice_id);
    expect((await linesOf(again.invoice_id)).map((l) => l.line_kind)).toEqual(['procedure']);
  });

  it('a check-in invoice still a draft also keeps the consultation off the completion draft', async () => {
    const { apt, invoiceId } = await checkedIn();
    const encounterId = await visitOf(apt.id, [{ name: 'X-ray', unit_price: '50.00' }]);
    const done = await complete(encounterId);
    expect(done.invoice_id).not.toBe(invoiceId);
    expect((await linesOf(done.invoice_id)).map((l) => l.line_kind)).toEqual(['procedure']);
  });

  it('*Create invoice* on the visit bills its procedures only', async () => {
    const { apt, invoiceId } = await checkedIn({ pay: true });
    const encounterId = await visitOf(apt.id);
    await complete(encounterId);
    const res = await post(ctx.accountant.token, `encounters/${encounterId}/invoice`);
    expect([200, 201]).toContain(res.status);
    expect(res.body.data.id).not.toBe(invoiceId);
    expect((res.body.data.items as Line[]).some((l) => l.line_kind === 'consultation')).toBe(false);
  });

  it('*Visits to invoice* never lists a visit paid at check-in as not invoiced', async () => {
    const { apt } = await checkedIn({ pay: true });
    const encounterId = await visitOf(apt.id);
    await complete(encounterId);
    const res = await get(ctx.accountant.token, 'billing/visits-to-invoice?state=not_invoiced');
    expect(res.status).toBe(200);
    expect((res.body.data.items as { encounter_id: string }[]).map((r) => r.encounter_id)).not.toContain(encounterId);
  });

  it('a visit without a check-in invoice still bills its consultation on completion', async () => {
    const { apt } = await checkedIn({ invoice: false });
    const encounterId = await visitOf(apt.id);
    const done = await complete(encounterId);
    expect((await linesOf(done.invoice_id)).map((l) => [l.line_kind, l.unit_price])).toEqual([['consultation', '200.00']]);
  });
});
