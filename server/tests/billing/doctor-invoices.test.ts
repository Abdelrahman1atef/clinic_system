import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { createAppointment, seedCycleContext, today, type CycleContext } from '../cycle/fixtures';

interface Summary { id: string; provider: { id: string } | null; appointment_id?: string | null }

/**
 * 037 (MVP v1.33 §12 rules 31–32, §15 attribution; reception note N16, owner decision D6): an invoice belongs to its visit's
 * doctor, else its plan's, else its appointment's (a check-in invoice). *My income*, the by-doctor report and the invoice lists
 * follow it, and a doctor's summary view lists exactly the invoices their income counts — their visits', plans' and check-in
 * invoices — without payment rows.
 */
describe('billing: a doctor\'s invoices and income follow attribution', () => {
  let ctx: CycleContext;
  let serviceId: string;
  let seq = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const get = (token: string, url: string) => request(app).get(`/api/v1/${url}`).set(bearer(token));
  const list = async (token: string, query = '') => {
    const res = await get(token, `invoices?take=100${query}`);
    expect(res.status).toBe(200);
    return res.body.data.items as Summary[];
  };

  const newPatient = async () => {
    seq += 1;
    return prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-DOC-${seq}`, first_name: 'Income', last_name: `Patient${seq}`, phone: `+9665000084${String(seq).padStart(2, '0')}` },
    });
  };

  /** A check-in invoice of `providerId`'s appointment today, issued (and paid in full when asked). */
  const checkInInvoice = async (providerId: string, pay: boolean) => {
    const patient = await newPatient();
    const apt = await createAppointment(ctx, { patientId: patient.id, providerId, status: 'checked_in' });
    const created = await post(ctx.receptionist.token, `appointments/${apt.id}/invoice`);
    expect(created.status).toBe(201);
    const id = created.body.data.invoice.id as string;
    const issued = await post(ctx.receptionist.token, `invoices/${id}/issue`);
    if (pay) await post(ctx.receptionist.token, `invoices/${id}/payments`, { amount: issued.body.data.patient_balance, payment_method: 'cash' });
    return { id, patientId: patient.id, appointmentId: apt.id };
  };

  /** An accepted plan of `providerId` with one 100 item, invoiced whole and issued. */
  const planInvoice = async (providerId: string) => {
    const patient = await newPatient();
    const plan = await post(ctx.ownerToken, 'treatment-plans', { patient_id: patient.id, title: 'Doctor plan' });
    const phase = await post(ctx.ownerToken, `treatment-plans/${plan.body.data.id}/phases`, { name: 'Phase 1' });
    await post(ctx.ownerToken, `treatment-phases/${phase.body.data.id}/procedures`, { service_id: serviceId, name: 'Crown', estimated_price: 100 });
    await post(ctx.ownerToken, `treatment-plans/${plan.body.data.id}/present`);
    expect((await post(ctx.ownerToken, `treatment-plans/${plan.body.data.id}/accept`, { acknowledgment_method: 'verbal' })).status).toBe(200);
    await prisma.treatmentPlan.update({ where: { id: plan.body.data.id }, data: { provider_id: providerId } });
    const invoice = await post(ctx.accountant.token, `treatment-plans/${plan.body.data.id}/invoices`, { scope: 'plan' });
    expect(invoice.status).toBe(201);
    await post(ctx.accountant.token, `invoices/${invoice.body.data.id}/issue`);
    return { id: invoice.body.data.id as string, planId: plan.body.data.id as string, patientId: patient.id };
  };

  let mineCheckIn: Awaited<ReturnType<typeof checkInInvoice>>;
  let otherCheckIn: Awaited<ReturnType<typeof checkInInvoice>>;
  let minePlan: Awaited<ReturnType<typeof planInvoice>>;
  let otherPlan: Awaited<ReturnType<typeof planInvoice>>;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    serviceId = (await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Crown', duration: 30, default_price: 100 } })).id;
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 200, follow_up_fee: 0 } });
    await prisma.user.update({ where: { id: ctx.otherDoctor.id }, data: { new_consultation_fee: 100, follow_up_fee: 0 } });
    mineCheckIn = await checkInInvoice(ctx.doctor.id, true);
    otherCheckIn = await checkInInvoice(ctx.otherDoctor.id, false);
    minePlan = await planInvoice(ctx.doctor.id);
    otherPlan = await planInvoice(ctx.otherDoctor.id);
    await post(ctx.accountant.token, `invoices/${minePlan.id}/payments`, { amount: '10.00', payment_method: 'cash' });
  });
  afterAll(disconnectDb);

  it('counts a paid check-in invoice in the doctor\'s income and in the by-doctor report alike', async () => {
    const income = await get(ctx.doctor.token, `billing/provider-income?from=${today()}&to=${today()}`);
    expect(income.status).toBe(200);
    // 230 (check-in 200 + VAT) + 115 (plan 100 + VAT) billed; 230 + 10 collected.
    expect(income.body.data).toMatchObject({ billed: '345.00', collected: '240.00' });
    const report = await get(ctx.ownerToken, `reports/revenue/by-doctor?from=${today()}&to=${today()}&fresh=true`);
    expect(report.status).toBe(200);
    const row = (report.body.data.rows as { provider: { id: string }; billed: string; collected_patients: string }[]).find((r) => r.provider.id === ctx.doctor.id);
    expect(row).toMatchObject({ billed: '345.00', collected_patients: '240.00' });
  });

  it('lists to the doctor their check-in and plan invoices, and nobody else\'s', async () => {
    const ids = (await list(ctx.doctor.token)).map((i) => i.id);
    expect(ids).toEqual(expect.arrayContaining([mineCheckIn.id, minePlan.id]));
    expect(ids).not.toContain(otherCheckIn.id);
    expect(ids).not.toContain(otherPlan.id);
  });

  it('opens their plan invoice as a summary (no payment rows) and refuses another doctor\'s', async () => {
    const mine = await get(ctx.doctor.token, `invoices/${minePlan.id}`);
    expect(mine.status).toBe(200);
    expect(mine.body.data).toMatchObject({ payments: [], credit_notes: [] });
    expect((await get(ctx.doctor.token, `invoices/${otherPlan.id}`)).status).toBe(404);
    expect((await get(ctx.otherDoctor.token, `invoices/${mineCheckIn.id}`)).status).toBe(404);
  });

  it('shows the doctor their plan\'s invoices on the plan and their patient\'s outstanding', async () => {
    const plan = await get(ctx.doctor.token, `treatment-plans/${minePlan.planId}/invoices`);
    expect(plan.status).toBe(200);
    expect((plan.body.data.invoices as { id: string }[]).map((i) => i.id)).toEqual([minePlan.id]);
    const outstanding = await get(ctx.doctor.token, `patients/${minePlan.patientId}/outstanding`);
    expect(outstanding.status).toBe(200);
    expect(JSON.stringify(outstanding.body.data)).toContain(minePlan.id);
  });

  it('names the appointment\'s doctor on a check-in invoice and filters the list by attribution', async () => {
    const all = await list(ctx.accountant.token);
    expect(all.find((i) => i.id === mineCheckIn.id)).toMatchObject({ provider: { id: ctx.doctor.id }, appointment_id: mineCheckIn.appointmentId });
    const filtered = (await list(ctx.accountant.token, `&provider_id=${ctx.doctor.id}`)).map((i) => i.id);
    expect(filtered).toEqual(expect.arrayContaining([mineCheckIn.id, minePlan.id]));
    expect(filtered).not.toContain(otherCheckIn.id);
  });
});
