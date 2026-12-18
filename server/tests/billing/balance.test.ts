import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

interface Balance { billed: string; paid: string; credits: string; outstanding: string; credit_due: string; insurer_pending: string; currency: string }

/**
 * 022 US5 (MVP v1.17 §12 rule 24, research R11): what a patient owes — `GET /patients/:id/balance` and `/outstanding` behind
 * Invoices Read (the assistant is refused; a doctor sees totals and their own visits' invoices), and the hub summary's `balance`.
 */
describe('billing: patient balance', () => {
  let ctx: CycleContext;
  let assistant: { token: string };
  let seq = 0;

  const get = (token: string, url: string) => request(app).get(`/api/v1/${url}`).set(bearer(token));
  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);

  const newPatient = async () => {
    seq += 1;
    return prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-BAL-${seq}`, first_name: 'Bal', last_name: `Patient${seq}`, phone: `+9665000072${String(seq).padStart(2, '0')}` } });
  };
  const issue = async (patientId: string, price: number) => {
    const draft = await post(ctx.accountant.token, 'invoices', { patient_id: patientId, items: [{ description: 'Work', unit_price: price }] });
    await post(ctx.accountant.token, `invoices/${draft.body.data.id}/issue`);
    return draft.body.data.id as string;
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    assistant = await createUserWithRoles(app, ctx, ['assistant']);
  });
  afterAll(disconnectDb);

  it('a patient with no invoices owes nothing; the currency comes from the organisation', async () => {
    const p = await newPatient();
    const res = await get(ctx.accountant.token, `patients/${p.id}/balance`);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ billed: '0.00', paid: '0.00', credits: '0.00', outstanding: '0.00', credit_due: '0.00', insurer_pending: '0.00', currency: 'SAR' });
    expect((await get(ctx.accountant.token, `patients/${p.id}/outstanding`)).body.data).toEqual({ items: [], total: 0 });
  });

  it('adds issued invoices, leaves drafts and cancelled ones out, and subtracts what was paid', async () => {
    const p = await newPatient();
    const a = await issue(p.id, 100); // 115.00
    await issue(p.id, 200); // 230.00
    await post(ctx.accountant.token, 'invoices', { patient_id: p.id, items: [{ description: 'Draft only', unit_price: 999 }] });
    const c = await issue(p.id, 50);
    // Audit FIN-14 (D2): an issued invoice is no longer cancelled through the API - an older cancelled one is set directly.
    await prisma.invoice.update({ where: { id: c }, data: { status: 'cancelled', cancelled_at: new Date(), cancellation_reason: 'Mistake' } });
    await post(ctx.accountant.token, `invoices/${a}/payments`, { amount: '15.00', payment_method: 'cash' });

    const balance = (await get(ctx.accountant.token, `patients/${p.id}/balance`)).body.data as Balance;
    expect(balance).toMatchObject({ billed: '345.00', paid: '15.00', credits: '0.00', outstanding: '330.00', insurer_pending: '0.00' });

    const outstanding = (await get(ctx.accountant.token, `patients/${p.id}/outstanding`)).body.data;
    expect(outstanding.total).toBe(2);
    expect(outstanding.items.map((i: { patient_balance: string }) => i.patient_balance).sort()).toEqual(['100.00', '230.00']);
    expect(outstanding.items.every((i: { status: string }) => ['issued', 'partially_paid', 'overdue'].includes(i.status))).toBe(true);
  });

  it('an invoice paid in full leaves the outstanding list', async () => {
    const p = await newPatient();
    const id = await issue(p.id, 100);
    await post(ctx.accountant.token, `invoices/${id}/payments`, { amount: '115.00', payment_method: 'card' });
    expect((await get(ctx.accountant.token, `patients/${p.id}/balance`)).body.data).toMatchObject({ billed: '115.00', paid: '115.00', outstanding: '0.00' });
    expect((await get(ctx.accountant.token, `patients/${p.id}/outstanding`)).body.data.total).toBe(0);
  });

  it('shows what the insurer still owes apart from the patient balance', async () => {
    const p = await newPatient();
    const id = await issue(p.id, 100);
    await prisma.invoice.update({ where: { id }, data: { insurer_balance: 40, insurer_total: 40 } });
    expect((await get(ctx.accountant.token, `patients/${p.id}/balance`)).body.data).toMatchObject({ outstanding: '115.00', insurer_pending: '40.00' });
  });

  // MVP v1.17 §12 rule 20: a credit note on a share already paid leaves a negative balance — a credit due back to the payer.
  it('a negative patient balance is a credit due, apart from the outstanding sum of what is still owed', async () => {
    const p = await newPatient();
    const paid = await issue(p.id, 100); // 115.00, paid then credited in full: patient balance -115.00, still `paid`
    await post(ctx.accountant.token, `invoices/${paid}/payments`, { amount: '115.00', payment_method: 'cash' });
    const credited = await post(ctx.accountant.token, `invoices/${paid}/credit-notes`, { reason: 'Procedure not done', patient_amount: '115.00' });
    expect(credited.status).toBe(201);
    expect(credited.body.data.invoice).toMatchObject({ status: 'paid', patient_balance: '-115.00' });
    await issue(p.id, 200); // 230.00 still owed

    const balance = (await get(ctx.accountant.token, `patients/${p.id}/balance`)).body.data as Balance;
    expect(balance).toMatchObject({ billed: '345.00', paid: '115.00', credits: '115.00', outstanding: '230.00', credit_due: '115.00', insurer_pending: '0.00' });
    // The outstanding list is what is owed only; the hub summary carries the same figures.
    expect((await get(ctx.accountant.token, `patients/${p.id}/outstanding`)).body.data.items.map((i: { patient_balance: string }) => i.patient_balance)).toEqual(['230.00']);
    expect((await get(ctx.ownerToken, `patients/${p.id}/summary`)).body.data.balance).toMatchObject({ outstanding: '230.00', credit_due: '115.00' });
    // A doctor's summary scope sees the same totals (rule 24).
    expect((await get(ctx.doctor.token, `patients/${p.id}/balance`)).body.data).toMatchObject({ outstanding: '230.00', credit_due: '115.00' });
  });

  it('what the insurers still owe is the sum of positive insurer balances (a credit due to an insurer does not lower it)', async () => {
    const p = await newPatient();
    const owed = await issue(p.id, 100);
    await prisma.invoice.update({ where: { id: owed }, data: { insurer_balance: 40, insurer_total: 40 } });
    const credit = await issue(p.id, 100);
    await prisma.invoice.update({ where: { id: credit }, data: { insurer_balance: -25, insurer_total: 40, credit_insurer: 40, insurer_paid: 25 } });
    expect((await get(ctx.accountant.token, `patients/${p.id}/balance`)).body.data).toMatchObject({ outstanding: '230.00', credit_due: '0.00', insurer_pending: '40.00' });
  });

  it('needs Invoices Read: the assistant is refused (it was Patients Read); receptionist and accountant read', async () => {
    const p = await newPatient();
    expect((await get(assistant.token, `patients/${p.id}/balance`)).status).toBe(403);
    expect((await get(assistant.token, `patients/${p.id}/outstanding`)).status).toBe(403);
    expect((await get(ctx.receptionist.token, `patients/${p.id}/balance`)).status).toBe(200);
    expect((await get(ctx.accountant.token, `patients/${p.id}/outstanding`)).status).toBe(200);
  });

  it('an unknown or foreign patient is 404', async () => {
    expect((await get(ctx.accountant.token, 'patients/6f1d2c3b-0000-4000-8000-000000000000/balance')).status).toBe(404);
    const other = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Other org' } });
    const branch = await prisma.branch.create({ data: { organization_id: other.id, name: 'O', code: 'OB' } });
    const stranger = await prisma.patient.create({ data: { branch_id: branch.id, patient_number: 'X-BAL', first_name: 'S', last_name: 'T', phone: '+966500007299' } });
    expect((await get(ctx.accountant.token, `patients/${stranger.id}/balance`)).status).toBe(404);
  });

  describe('a doctor (Invoices Read is summary)', () => {
    it('sees the totals, and in the outstanding list only the invoices of their own visits', async () => {
      const p = await newPatient();
      const mine = await startVisit(app, ctx.doctor.token, { patient_id: p.id, chief_complaint: 'Pain' });
      await post(ctx.doctor.token, `encounters/${mine.id}/procedures`, { name: 'Filling', unit_price: '100.00' });
      const done = await post(ctx.doctor.token, `encounters/${mine.id}/complete`);
      await post(ctx.accountant.token, `invoices/${done.body.data.invoice_id}/issue`);
      await issue(p.id, 40); // a manual invoice: no visit of theirs

      const balance = (await get(ctx.doctor.token, `patients/${p.id}/balance`)).body.data as Balance;
      expect(balance.outstanding).toBe('161.00');
      const outstanding = (await get(ctx.doctor.token, `patients/${p.id}/outstanding`)).body.data;
      expect(outstanding.items.map((i: { patient_balance: string }) => i.patient_balance)).toEqual(['115.00']);
      expect(outstanding.items[0]).not.toHaveProperty('payments');
    });
  });

  describe('the hub summary', () => {
    it('carries `balance` for Invoices Read holders (doctor included) and leaves the key out for an assistant', async () => {
      const p = await newPatient();
      await issue(p.id, 100);
      const owner = await get(ctx.ownerToken, `patients/${p.id}/summary`);
      expect(owner.body.data.balance).toMatchObject({ outstanding: '115.00', currency: 'SAR' });
      const doctor = await get(ctx.doctor.token, `patients/${p.id}/summary`);
      expect(doctor.body.data.balance).toMatchObject({ outstanding: '115.00' });
      const assistantSummary = await get(assistant.token, `patients/${p.id}/summary`);
      expect(assistantSummary.status).toBe(200);
      expect(assistantSummary.body.data).not.toHaveProperty('balance');
    });
  });
});
