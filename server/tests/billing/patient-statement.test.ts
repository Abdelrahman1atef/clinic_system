import bcrypt from 'bcryptjs';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { ADMIN_PASSWORD, bearer, createUserWithRoles, loginAs } from '../setup/auth';
import { zonedDateTime } from '../../src/shared/time';
import { seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

interface Row {
  invoice_id: string;
  invoice_number: string | null;
  date: string;
  time: string;
  visit: { id: string; number: string } | null;
  lines: string[];
  billed: string;
  paid: string | null;
  credited: string | null;
  owing: string;
  credit_due: string;
  payments: Array<{ payment_number: string; kind: string; amount: string; received_by: { name: string } }>;
  credit_notes: Array<{ credit_number: string; amount: string }>;
  return_requested: string[];
}
interface Table { number: number; doctor: { id: string; name: string } | null; rows: Row[]; totals: { billed: string; paid: string | null; credited: string | null; owing: string; credit_due: string } }
interface Statement { tables: Table[]; totals: Table['totals']; truncated: boolean; limit: number; scope: string; period: { from: string | null; to: string | null } }

/**
 * v1.63.11 (MVP §12 rule 45, §21 Billing 47-57): the account statement by doctor - numbered tables per doctor, rows by the date and time of the visit they bill, the
 * invoices' own figures (net of credit notes and refunds), credit due never netted, a doctor's own tables without any money that moved, every branch.
 */
describe('billing: the account statement by doctor (§12 rule 45)', () => {
  let ctx: CycleContext;
  let assistant: { token: string };
  let patientId: string;
  let seq = 0;

  const get = (token: string, url: string) => request(app).get(`/api/v1/${url}`).set(bearer(token));
  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const statement = async (token: string, id = patientId, query = ''): Promise<{ status: number; body: { data: Statement } }> => (await get(token, `patients/${id}/statement${query}`)) as never;

  const newPatient = async () => {
    seq += 1;
    return (await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-STM-${seq}`, first_name: 'Stmt', last_name: `Patient${seq}`, phone: `+9665000092${String(seq).padStart(2, '0')}` } })).id;
  };

  /** A visit of `token`'s doctor with one 100.00 service (115.00 with VAT), completed and its invoice issued. */
  const visitBilled = async (token: string, patient: string, name = 'Filling', price = '100.00') => {
    const visit = await startVisit(app, token, { patient_id: patient, chief_complaint: 'Pain' });
    const procedure = await post(token, `encounters/${visit.id}/procedures`, { name, unit_price: price });
    expect(procedure.status).toBe(201);
    const done = await post(token, `encounters/${visit.id}/complete`);
    expect(done.status).toBe(200);
    const invoiceId = done.body.data.invoice_id as string;
    expect((await post(ctx.accountant.token, `invoices/${invoiceId}/issue`)).status).toBe(200);
    return { visitId: visit.id, invoiceId, procedureId: procedure.body.data.id as string, number: visit.encounter_number };
  };
  const pay = async (invoiceId: string, amount: string) => {
    const res = await post(ctx.accountant.token, `invoices/${invoiceId}/payments`, { amount, payment_method: 'cash' });
    expect(res.status).toBe(201);
    return res.body.data as { id: string; payment_number: string };
  };

  let first: Awaited<ReturnType<typeof visitBilled>>;
  let second: Awaited<ReturnType<typeof visitBilled>>;
  let manualInvoice: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    assistant = await createUserWithRoles(app, ctx, ['assistant']);
    patientId = await newPatient();
    // Dr A's visit (paid in full), then Dr B's visit (part paid, part refunded), then a hand-made invoice with no doctor
    first = await visitBilled(ctx.doctor.token, patientId, 'Filling');
    await pay(first.invoiceId, '115.00');
    second = await visitBilled(ctx.otherDoctor.token, patientId, 'Crown', '200.00');
    const part = await pay(second.invoiceId, '100.00');
    expect((await post(ctx.accountant.token, `payments/${part.id}/refund`, { amount: '20.00', refund_kind: 'payment_error', reason: 'Receipt entered in error' })).status).toBe(201);
    const draft = await post(ctx.accountant.token, 'invoices', { patient_id: patientId, items: [{ description: 'Mouth guard', unit_price: 50 }] });
    manualInvoice = draft.body.data.id as string;
    expect((await post(ctx.accountant.token, `invoices/${manualInvoice}/issue`)).status).toBe(200);
  });
  afterAll(disconnectDb);

  describe('the whole statement (Invoices Read all)', () => {
    it('one numbered table per doctor, then the invoices of no doctor; the rows are linked to their visits', async () => {
      const res = await statement(ctx.accountant.token);
      expect(res.status).toBe(200);
      const { tables } = res.body.data;
      expect(tables.map((t) => t.number)).toEqual([1, 2, 3]);
      expect(tables[0].doctor?.id).toBe(ctx.doctor.id);
      expect(tables[1].doctor?.id).toBe(ctx.otherDoctor.id);
      expect(tables[2].doctor).toBeNull();
      expect(tables[0].rows[0]).toMatchObject({ invoice_id: first.invoiceId, lines: ['Filling'], visit: { id: first.visitId, number: first.number } });
      expect(tables[2].rows[0]).toMatchObject({ invoice_id: manualInvoice, visit: null, lines: ['Mouth guard'] });
      expect(tables[0].rows[0].date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(tables[0].rows[0].time).toMatch(/^\d{2}:\d{2}$/);
    });

    it('keeps a billed visit under its frozen financial provider after the encounter provider changes', async () => {
      const patient = await newPatient();
      const billed = await visitBilled(ctx.doctor.token, patient, 'Frozen attribution');
      await prisma.encounter.update({ where: { id: billed.visitId }, data: { provider_id: ctx.otherDoctor.id } });

      const { tables } = (await statement(ctx.accountant.token, patient)).body.data;
      expect(tables).toHaveLength(1);
      expect(tables[0].doctor?.id).toBe(ctx.doctor.id);
      expect(tables[0].rows[0]).toMatchObject({ invoice_id: billed.invoiceId, lines: ['Frozen attribution'] });
      const previousProviderView = (await statement(ctx.doctor.token, patient)).body.data;
      expect(previousProviderView.tables).toHaveLength(1);
      expect(previousProviderView.tables[0].doctor?.id).toBe(ctx.doctor.id);
      expect((await statement(ctx.otherDoctor.token, patient)).body.data.tables).toEqual([]);
    });

    it('shows each invoice\'s own figures - paid net of the refund - and totals what the patient paid at each doctor', async () => {
      const { tables, totals } = (await statement(ctx.accountant.token)).body.data;
      expect(tables[0].rows[0]).toMatchObject({ billed: '115.00', paid: '115.00', credited: '0.00', owing: '0.00', credit_due: '0.00' });
      expect(tables[1].rows[0]).toMatchObject({ billed: '230.00', paid: '80.00', credited: '0.00', owing: '150.00', credit_due: '0.00' });
      expect(tables[1].rows[0].payments.map((p) => p.kind).sort()).toEqual(['payment', 'refund']);
      expect(tables[0].totals).toMatchObject({ billed: '115.00', paid: '115.00', owing: '0.00' });
      expect(tables[1].totals).toMatchObject({ billed: '230.00', paid: '80.00', owing: '150.00' });
      expect(tables[2].rows[0]).toMatchObject({ billed: '57.50', paid: '0.00', owing: '57.50' });
      expect(totals).toMatchObject({ billed: '402.50', paid: '195.00', owing: '207.50', credit_due: '0.00' });
    });

    it('a credit due is shown positive beside an owing of 0 and never netted against what is owed', async () => {
      const patient = await newPatient();
      const paid = await visitBilled(ctx.doctor.token, patient);
      await pay(paid.invoiceId, '115.00');
      const open = await visitBilled(ctx.doctor.token, patient, 'Scaling', '60.00');
      expect((await post(ctx.accountant.token, `invoices/${paid.invoiceId}/credit-notes`, { reason: 'Price correction', patient_amount: '40.00' })).status).toBe(201);
      const { tables, totals } = (await statement(ctx.accountant.token, patient)).body.data;
      const rows = tables[0].rows;
      const credited = rows.find((r) => r.invoice_id === paid.invoiceId) as Row;
      expect(credited).toMatchObject({ owing: '0.00', credit_due: '40.00', credited: '40.00' });
      expect(credited.credit_notes).toHaveLength(1);
      expect(rows.find((r) => r.invoice_id === open.invoiceId)).toMatchObject({ owing: '69.00', credit_due: '0.00' });
      expect(totals).toMatchObject({ owing: '69.00', credit_due: '40.00' });
    });

    it('a return asked for shows beside the service - no amount, no reason, no requester - and an approved one is its credit note', async () => {
      const patient = await newPatient();
      const billed = await visitBilled(ctx.doctor.token, patient);
      const asked = await post(ctx.receptionist.token, `procedures/${billed.procedureId}/return-requests`, { reason: 'Charged by mistake - private', kind: 'whole' });
      expect(asked.status).toBe(201);
      const raw = await statement(ctx.accountant.token, patient);
      expect(raw.body.data.tables[0].rows[0].return_requested).toEqual(['Filling']);
      expect(JSON.stringify(raw.body)).not.toContain('Charged by mistake');
      expect((await post(ctx.accountant.token, `return-requests/${asked.body.data.id}/approve`)).status).toBe(200);
      const after = (await statement(ctx.accountant.token, patient)).body.data.tables[0].rows[0];
      expect(after.return_requested).toEqual([]);
      expect(after.credit_notes).toHaveLength(1);
      expect(after).toMatchObject({ owing: '0.00', credited: '115.00' });
    });

    it('a patient with nothing issued has an empty statement; drafts and cancelled invoices are never listed', async () => {
      const patient = await newPatient();
      const draft = await post(ctx.accountant.token, 'invoices', { patient_id: patient, items: [{ description: 'Draft only', unit_price: 10 }] });
      expect(draft.status).toBe(201);
      const empty = (await statement(ctx.accountant.token, patient)).body.data;
      expect(empty.tables).toEqual([]);
      expect(empty.totals).toMatchObject({ billed: '0.00', owing: '0.00', credit_due: '0.00' });
      expect((await post(ctx.accountant.token, `invoices/${draft.body.data.id}/cancel`, { reason: 'Mistake' })).status).toBe(200);
      expect((await statement(ctx.accountant.token, patient)).body.data.tables).toEqual([]);
    });

    // Pinned moment, independent of when the suite runs: 21:30 UTC is already the next day in Riyadh (UTC+3).
    it('a visit at 21:30 UTC belongs to the next calendar day of the clinic, not the UTC day', async () => {
      const patient = await newPatient();
      // only Date is faked (timers stay real); the invoice is issued at that moment, so its date is the clinic's day at that instant
      jest.useFakeTimers({ now: new Date('2026-03-10T21:30:00.000Z'), doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'queueMicrotask', 'performance', 'hrtime'] });
      try {
        await visitBilled(ctx.doctor.token, patient);
      } finally {
        jest.useRealTimers();
      }
      const clinicDay = await statement(ctx.accountant.token, patient, '?from=2026-03-11&to=2026-03-11');
      expect(clinicDay.body.data.tables).toHaveLength(1);
      expect((await statement(ctx.accountant.token, patient, '?from=2026-03-10&to=2026-03-10')).body.data.tables).toEqual([]);
    });

    it('a period narrows it by the invoice date; a period that ends before it starts is refused', async () => {
      // the period is the clinic's calendar day (Asia/Riyadh here), not the UTC day
      const org = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId }, select: { timezone: true } });
      const today = zonedDateTime(new Date(), org.timezone).date;
      const inside = await statement(ctx.accountant.token, patientId, `?from=${today}&to=${today}`);
      expect(inside.body.data.period).toEqual({ from: today, to: today });
      expect(inside.body.data.tables.length).toBeGreaterThan(0);
      const outside = await statement(ctx.accountant.token, patientId, '?from=2000-01-01&to=2000-12-31');
      expect(outside.body.data.tables).toEqual([]);
      expect((await statement(ctx.accountant.token, patientId, `?from=${today}&to=2000-01-01`)).status).toBeGreaterThanOrEqual(400);
      expect((await statement(ctx.accountant.token, patientId, '?from=yesterday')).status).toBeGreaterThanOrEqual(400);
    });

    it('is cut at the limit: the latest invoices, `truncated`, and the totals cover only the rows shown', async () => {
      process.env.STATEMENT_LIMIT = '2';
      try {
        const res = (await statement(ctx.accountant.token)).body.data;
        expect(res.truncated).toBe(true);
        expect(res.limit).toBe(2);
        expect(res.tables.flatMap((t) => t.rows)).toHaveLength(2);
        const shown = res.tables.flatMap((t) => t.rows).reduce((sum, r) => sum + Number(r.billed), 0);
        expect(Number(res.totals.billed)).toBe(shown);
      } finally {
        delete process.env.STATEMENT_LIMIT;
      }
      expect((await statement(ctx.accountant.token)).body.data.truncated).toBe(false);
    });
  });

  describe('who reads what', () => {
    it('Owner, Admin-like readers (the Receptionist) get every doctor and each payment with who took it; the Assistant is refused', async () => {
      const desk = (await statement(ctx.receptionist.token)).body.data;
      expect(desk.scope).toBe('all');
      expect(desk.tables).toHaveLength(3);
      expect(desk.tables[0].rows[0].payments[0].received_by.name).toBeTruthy();
      expect((await statement(assistant.token)).status).toBe(403);
    });

    it('a doctor gets only their own tables with the share billed and the balance - and the raw answer holds no payment, paid figure, credit note or other doctor', async () => {
      const own = await statement(ctx.otherDoctor.token);
      expect(own.status).toBe(200);
      const data = own.body.data;
      expect(data.scope).toBe('summary');
      expect(data.tables).toHaveLength(1);
      expect(data.tables[0].doctor?.id).toBe(ctx.otherDoctor.id);
      expect(data.tables[0].rows[0]).toMatchObject({ invoice_id: second.invoiceId, billed: '230.00', owing: '150.00', paid: null, credited: null, payments: [], credit_notes: [], return_requested: [] });
      expect(data.tables[0].totals).toMatchObject({ paid: null, credited: null });
      expect(data.totals).toMatchObject({ paid: null, credited: null, billed: '230.00' });
      const raw = JSON.stringify(own.body);
      const doctorA = await prisma.user.findUniqueOrThrow({ where: { id: ctx.doctor.id } });
      expect(raw).not.toContain(`${doctorA.first_name} ${doctorA.last_name}`);
      expect(raw).not.toContain(first.invoiceId);
      expect(raw).not.toContain(manualInvoice);
      expect(raw).not.toMatch(/PAY-\d|CN-\d|received_by/);
      // a doctor who saw the patient but is not the one of the second visit sees their own table only
      const other = await statement(ctx.doctor.token);
      expect(other.body.data.tables).toHaveLength(1);
      expect(other.body.data.tables[0].rows[0].invoice_id).toBe(first.invoiceId);
    });

    it('fails closed: a custom role with Invoices Read at own gets the narrowed statement, never every table and payment', async () => {
      const role = await prisma.role.create({ data: { organization_id: ctx.organizationId, name: 'Own reader', slug: 'own-reader' } });
      const read = await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource: 'invoices', action: 'read' } } });
      await prisma.rolePermission.create({ data: { role_id: role.id, permission_id: read.id, scope: 'own' } });
      const email = 'own-reader@test.clinic';
      await prisma.user.create({
        data: {
          organization_id: ctx.organizationId, branch_id: ctx.branchId, email, password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4), first_name: 'Own', last_name: 'Reader',
          user_roles: { create: [{ role_id: role.id }] },
        },
      });
      const res = await statement(await loginAs(app, email));
      expect(res.status).toBe(200);
      expect(res.body.data.scope).toBe('summary');
      expect(res.body.data.tables).toEqual([]);
      expect(JSON.stringify(res.body)).not.toMatch(/PAY-\d|CN-\d|received_by/);
    });

    it('a doctor who never saw the patient gets an empty statement, not another doctor\'s', async () => {
      const stranger = await createUserWithRoles(app, ctx, ['doctor']);
      const res = await statement(stranger.token);
      expect(res.status).toBe(200);
      expect(res.body.data.tables).toEqual([]);
    });
  });

  describe('branches (§6 rule 35)', () => {
    it('a reader limited to another branch sees every branch\'s tables, as the patient file does; the visit links read, and a write in the other branch still answers 404', async () => {
      const north = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'North', code: 'NRT-STM' } });
      const limited = await createUserWithRoles(app, ctx, ['receptionist']);
      await prisma.user.update({ where: { id: limited.userId }, data: { branch_id: north.id } });
      await prisma.userBranch.deleteMany({ where: { user_id: limited.userId } });
      await prisma.userBranch.create({ data: { organization_id: ctx.organizationId, user_id: limited.userId, branch_id: north.id } as never });
      const res = await statement(limited.token);
      expect(res.status).toBe(200);
      expect(res.body.data.tables).toHaveLength(3);
      expect(res.body.data.tables[0].rows[0].visit).toMatchObject({ number: first.number });
      // reading the invoice of that branch by its id is clinic-wide (§6 rule 35) - the link works for whoever may read it; a write there answers 404
      expect((await get(limited.token, `invoices/${first.invoiceId}`)).status).toBe(200);
      expect((await post(limited.token, `invoices/${first.invoiceId}/payments`, { amount: '1.00', payment_method: 'cash' })).status).toBe(404);
    });
  });
});
