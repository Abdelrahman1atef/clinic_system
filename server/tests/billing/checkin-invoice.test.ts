import request from 'supertest';
import { randomUUID } from 'node:crypto';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { createAppointment, dayFromToday, seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

interface Line { line_kind: string; description: string; unit_price: string; quantity: number }
interface InvoiceBody {
  id: string; status: string; appointment_id: string | null; encounter_id: string | null; treatment_plan_id: string | null;
  patient_total: string; insurer_total: string; patient_balance: string; items: Line[]; provider: { id: string } | null;
}

/**
 * 037 (MVP v1.33 §12 rule 28; reception notes N13/N16/N18, owner decision D4): the check-in invoice — the consultation of an
 * appointment of today, prepared at reception before the doctor sees the patient, then issued and paid like any invoice.
 */
describe('billing: the check-in invoice (rule 28)', () => {
  let ctx: CycleContext;
  let assistant: { token: string; userId: string };
  let seq = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const checkInInvoice = (token: string, appointmentId: string) => post(token, `appointments/${appointmentId}/invoice`);

  const newPatient = async () => {
    seq += 1;
    return prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-CHK-${seq}`, first_name: 'Desk', last_name: `Patient${seq}`, phone: `+9665000081${String(seq).padStart(2, '0')}` },
    });
  };

  /** An appointment of today (unless told otherwise) of a new patient with the fixture doctor (new consultation 200). */
  const appointment = async (o: Parameters<typeof createAppointment>[1] = {}) => createAppointment(ctx, { patientId: (await newPatient()).id, ...o });

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    assistant = await createUserWithRoles(app, ctx, ['assistant']);
    // The fixture doctor charges 200 for a new consultation; the other doctor has no fee of their own (clinic defaults 0).
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 200, follow_up_fee: 0 } });
  });
  afterAll(disconnectDb);

  it('prepares a draft of the appointment with one consultation line at the doctor\'s fee, then answers with the same one', async () => {
    const apt = await appointment();
    const first = await checkInInvoice(ctx.receptionist.token, apt.id);
    expect(first.status).toBe(201);
    expect(first.body.data.created).toBe(true);
    const invoice = first.body.data.invoice as InvoiceBody;
    expect(invoice).toMatchObject({ status: 'draft', appointment_id: apt.id, encounter_id: null, treatment_plan_id: null, provider: { id: ctx.doctor.id } });
    expect(invoice.items.map((l) => [l.line_kind, l.unit_price, l.quantity])).toEqual([['consultation', '200.00', 1]]);

    const again = await checkInInvoice(ctx.receptionist.token, apt.id);
    expect(again.status).toBe(200);
    expect(again.body.data).toMatchObject({ created: false, invoice: { id: invoice.id } });
    expect(await prisma.invoice.count({ where: { appointment_id: apt.id } })).toBe(1);
  });

  it('records the creation in the audit log with the appointment', async () => {
    const apt = await appointment({ status: 'checked_in' });
    const res = await checkInInvoice(ctx.receptionist.token, apt.id);
    expect(res.status).toBe(201);
    const entry = await waitForAudit({ entity_type: 'invoice', entity_id: res.body.data.invoice.id, action: 'create' });
    expect(entry.user_id).toBe(ctx.receptionist.id);
    expect((entry.changes as Record<string, { after: unknown }>).appointment_id.after).toBe(apt.id);
  });

  it('refuses when there is nothing to collect (fee 0): 422 invoice.no_consultation_fee', async () => {
    const apt = await appointment({ providerId: ctx.otherDoctor.id });
    const res = await checkInInvoice(ctx.receptionist.token, apt.id);
    expect(res.status).toBe(422);
    expect(res.body.message).toBe(msg('invoice.no_consultation_fee'));
    expect(await prisma.invoice.count({ where: { appointment_id: apt.id } })).toBe(0);
  });

  it.each([
    ['tomorrow', { date: dayFromToday(1) }],
    ['cancelled', { status: 'cancelled' as const }],
    ['no-show', { status: 'no_show' as const }],
    ['completed', { status: 'completed' as const }],
  ])('refuses an appointment that is %s: 409 invoice.appointment_not_billable', async (_label, options) => {
    const apt = await appointment(options);
    const res = await checkInInvoice(ctx.receptionist.token, apt.id);
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(msg('invoice.appointment_not_billable'));
  });

  it('refuses when the visit already has a live invoice with the consultation: 409 invoice.visit_already_invoiced', async () => {
    const apt = await appointment({ status: 'checked_in' });
    const visit = await startVisit(app, ctx.doctor.token, { appointment_id: apt.id, chief_complaint: 'Pain' });
    const done = await post(ctx.doctor.token, `encounters/${visit.id}/complete`);
    expect(done.status).toBe(200);
    expect(done.body.data.invoice_id).toEqual(expect.any(String));
    // The visit is invoiced with its consultation; the appointment is put back in the chair to reach the rule.
    await prisma.appointment.update({ where: { id: apt.id }, data: { status: 'in_progress' } });
    const res = await checkInInvoice(ctx.receptionist.token, apt.id);
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(msg('invoice.visit_already_invoiced'));
  });

  it('is for Invoices Create holders: the doctor and the assistant are refused, an unknown appointment is not found', async () => {
    const apt = await appointment();
    expect((await checkInInvoice(ctx.doctor.token, apt.id)).status).toBe(403);
    expect((await checkInInvoice(assistant.token, apt.id)).status).toBe(403);
    const unknown = await checkInInvoice(ctx.receptionist.token, randomUUID());
    expect(unknown.status).toBe(404);
  });

  it('charges an insured patient their copay of the consultation; the insurer\'s share stays on the invoice', async () => {
    const apt = await appointment();
    const company = await prisma.insuranceCompany.create({ data: { organization_id: ctx.organizationId, name: 'Desk Insurance' } });
    await prisma.patient.update({ where: { id: apt.patient_id }, data: { national_id: '2100000001', national_id_type: 'iqama' } });
    await prisma.patientCoverage.create({
      data: {
        patient_id: apt.patient_id, file_type: 'insurance', insurance_company_id: company.id, card_expiry: new Date(Date.UTC(2030, 0, 1)),
        copay_pct: 20, is_current: true, valid_from: new Date(Date.UTC(2020, 0, 1)), recorded_by: ctx.userId,
      },
    });
    const res = await checkInInvoice(ctx.receptionist.token, apt.id);
    expect(res.status).toBe(201);
    // 200 net: the patient pays 20 % (40) and VAT on it; the insurer owes the rest.
    expect(res.body.data.invoice).toMatchObject({ patient_total: '46.00', insurer_total: '184.00' });
  });

  it('is then an ordinary invoice: issued with a number and paid in full', async () => {
    const apt = await appointment({ status: 'checked_in' });
    const created = await checkInInvoice(ctx.receptionist.token, apt.id);
    const id = created.body.data.invoice.id as string;
    const issued = await post(ctx.receptionist.token, `invoices/${id}/issue`);
    expect(issued.status).toBe(200);
    expect(issued.body.data.invoice_number).toMatch(/^INV-\d{4}-\d{5}$/);
    const paid = await post(ctx.receptionist.token, `invoices/${id}/payments`, { amount: issued.body.data.patient_balance, payment_method: 'cash' });
    expect(paid.status).toBe(201);
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id } })).status).toBe('paid');
  });
});
