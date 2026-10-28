import bcrypt from 'bcryptjs';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { ADMIN_PASSWORD, bearer, createUserWithRoles, loginAs } from '../setup/auth';
import { startAudit } from '../setup/audit';
import { createAppointment, seedCycleContext, type CycleContext } from '../cycle/fixtures';

interface PaymentRow { id: string; received_by: string; patient_id: string; invoice_id: string; amount: string }
interface CashSummary {
  by_receiver: { receiver: { id: string }; received: string }[];
  payments: { id: string }[];
  refunds: { id: string }[];
  total_received: string;
}

/**
 * 050 (MVP v1.48 §20 (a), FR-004–FR-006, FR-010): Payments Read (a) — the system Receptionist's since 050 — is the payments and
 * refunds she recorded in the work lists: `GET /payments` without a patient or an invoice, and the cash summary. A patient's or
 * an invoice's payments and the Today board's `fee_payments` stay whole (the patient file). A full grant is unchanged. Before
 * 050 every scope but `summary` read as everyone's — this suite is the regression test of that fail-open.
 */
describe('billing: Payments Read (a) — her own in the work lists, the patient file whole', () => {
  let ctx: CycleContext;
  let colleague: { userId: string; token: string };
  let patientId: string;
  let invoiceId: string;
  let otherInvoiceId: string;
  let mine: string;
  let theirs: string;
  let accounts: string;
  let seq = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const get = (token: string, url: string) => request(app).get(`/api/v1/${url}`).set(bearer(token));
  const list = async (token: string, query = '') => {
    const res = await get(token, `payments${query}`);
    expect(res.status).toBe(200);
    return res.body.data as { items: PaymentRow[]; total: number };
  };

  const issued = async (patient: string) => {
    const draft = await post(ctx.accountant.token, 'invoices', { patient_id: patient, items: [{ description: 'Filling', unit_price: 100 }] });
    expect(draft.status).toBe(201);
    expect((await post(ctx.accountant.token, `invoices/${draft.body.data.id}/issue`)).status).toBe(200);
    return draft.body.data.id as string;
  };
  const newPatient = async () => {
    seq += 1;
    return (
      await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-OWN-${seq}`, first_name: 'Own', last_name: `Scope${seq}`, phone: `+9665000072${String(seq).padStart(2, '0')}` } })
    ).id;
  };
  const pay = async (token: string, invoice: string, amount: string, payment_method = 'cash') => {
    const res = await post(token, `invoices/${invoice}/payments`, { amount, payment_method });
    expect(res.status).toBe(201);
    return res.body.data.id as string;
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    colleague = await createUserWithRoles(app, ctx, ['receptionist']);
    patientId = await newPatient();
    invoiceId = await issued(patientId);
    otherInvoiceId = await issued(await newPatient());
    mine = await pay(ctx.receptionist.token, invoiceId, '10.00');
    theirs = await pay(colleague.token, invoiceId, '5.00', 'card');
    accounts = await pay(ctx.accountant.token, otherInvoiceId, '7.00');
  });
  afterAll(disconnectDb);

  describe('GET /payments', () => {
    it('lists only the rows she recorded when no patient or invoice is named', async () => {
      const page = await list(ctx.receptionist.token);
      expect(page.items.map((p) => p.id)).toEqual([mine]);
      expect(page.total).toBe(1);
      expect(page.items.every((p) => p.received_by === ctx.receptionist.id)).toBe(true);
      expect((await list(colleague.token)).items.map((p) => p.id)).toEqual([theirs]);
    });

    it('naming another person gives an empty list (the own filter is ANDed — nothing to probe); naming herself is her own', async () => {
      expect(await list(ctx.receptionist.token, `?received_by=${colleague.userId}`)).toMatchObject({ items: [], total: 0 });
      expect(await list(ctx.receptionist.token, `?received_by=${ctx.accountant.id}`)).toMatchObject({ items: [], total: 0 });
      expect((await list(ctx.receptionist.token, `?received_by=${ctx.receptionist.id}`)).items.map((p) => p.id)).toEqual([mine]);
    });

    it('a patient\'s or an invoice\'s payments stay whole (the patient file), whoever took them', async () => {
      const byPatient = await list(ctx.receptionist.token, `?patient_id=${patientId}`);
      expect(byPatient.items.map((p) => p.id).sort()).toEqual([mine, theirs].sort());
      const byInvoice = await list(ctx.receptionist.token, `?invoice_id=${invoiceId}`);
      expect(byInvoice.items.map((p) => p.id).sort()).toEqual([mine, theirs].sort());
      const detail = await get(ctx.receptionist.token, `invoices/${invoiceId}`);
      expect(detail.status).toBe(200);
      expect(detail.body.data.payments.map((p: { id: string }) => p.id).sort()).toEqual([mine, theirs].sort());
    });

    it('a full Payments Read (the accountant, the owner) is unchanged: everyone\'s rows, any receiver', async () => {
      expect((await list(ctx.accountant.token)).items.map((p) => p.id).sort()).toEqual([mine, theirs, accounts].sort());
      expect((await list(ctx.ownerToken, `?received_by=${colleague.userId}`)).items.map((p) => p.id)).toEqual([theirs]);
    });

    it('a custom role with Payments Read (a) behaves like the Receptionist — never as everyone\'s', async () => {
      const role = await prisma.role.create({ data: { organization_id: ctx.organizationId, name: 'Cashier', slug: 'cashier' } });
      const read = await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource: 'payments', action: 'read' } } });
      await prisma.rolePermission.create({ data: { role_id: role.id, permission_id: read.id, scope: 'own' } });
      const email = 'cashier-own@test.clinic';
      await prisma.user.create({
        data: {
          organization_id: ctx.organizationId, branch_id: ctx.branchId, email, password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4), first_name: 'Cash', last_name: 'Ier',
          user_roles: { create: [{ role_id: role.id }] },
        },
      });
      const cashier = { token: await loginAs(app, email) };
      expect(await list(cashier.token)).toMatchObject({ items: [], total: 0 });
      const summary = await get(cashier.token, 'billing/cash-summary');
      expect(summary.status).toBe(200);
      expect(summary.body.data).toMatchObject({ by_receiver: [], payments: [], total_received: '0.00' });
    });
  });

  describe('GET /billing/cash-summary', () => {
    it('under (a) holds only her rows, and By receiver only herself (fails closed)', async () => {
      const res = await get(ctx.receptionist.token, 'billing/cash-summary');
      expect(res.status).toBe(200);
      const s = res.body.data as CashSummary;
      expect(s.payments.map((p) => p.id)).toEqual([mine]);
      expect(s.by_receiver.map((r) => r.receiver.id)).toEqual([ctx.receptionist.id]);
      expect(s.total_received).toBe('10.00');
    });

    it('a full grant still sees every receiver of the day', async () => {
      const s = (await get(ctx.accountant.token, 'billing/cash-summary')).body.data as CashSummary;
      expect(s.by_receiver.map((r) => r.receiver.id).sort()).toEqual([ctx.receptionist.id, colleague.userId, ctx.accountant.id].sort());
      expect(s.total_received).toBe('22.00');
    });
  });

  describe('the Today board (§8 rule 25)', () => {
    it('fee_payments lists every payment of the check-in invoice to her, whoever recorded it', async () => {
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { default_new_consultation_fee: 150, checkin_payment_rule: 'any_amount' } });
      const apt = await createAppointment(ctx, { patientId: await newPatient(), status: 'scheduled' });
      expect((await post(ctx.receptionist.token, `appointments/${apt.id}/check-in`)).status).toBe(200);
      const invoice = await post(ctx.receptionist.token, `appointments/${apt.id}/invoice`);
      const checkInInvoice = invoice.body.data.invoice.id as string;
      expect((await post(ctx.receptionist.token, `invoices/${checkInInvoice}/issue`)).status).toBe(200);
      await pay(ctx.receptionist.token, checkInInvoice, '100.00');
      await pay(ctx.accountant.token, checkInInvoice, '50.00', 'card');

      const board = await get(ctx.receptionist.token, 'appointments/today');
      const card = (board.body.data.cards as { appointment: { id: string }; fee_payments: { received_by: { id: string } }[] }[]).find((c) => c.appointment.id === apt.id);
      expect(card?.fee_payments.map((p) => p.received_by.id)).toEqual([ctx.receptionist.id, ctx.accountant.id]);
    });
  });
});
