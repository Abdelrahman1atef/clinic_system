import bcrypt from 'bcryptjs';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { ADMIN_PASSWORD, bearer, createUserWithRoles, loginAs } from '../setup/auth';
import { seedCycleContext, startVisit, today, type CycleContext, type CycleUser } from '../cycle/fixtures';

interface Income { provider: { id: string } | null; providers: { id: string }[]; billed: string }
interface Receivables { invoices: { id: string }[]; total: string }

/**
 * 050 (MVP v1.48 §12 rules 22, 25, §20 *Income*, FR-001, FR-003, FR-004; owner decision D1): the doctors' income, the insurer
 * receivables and the insurer-payment list need Income Read — the Receptionist and the Assistant are refused by the API (not
 * only the sidebar); a doctor's (a) reads only their own; Owner, Admin and Accountant read anyone's. The grant's scope is mapped
 * explicitly: before 050 any scope but `summary` read as everyone's, so a custom (a) grant would have opened every doctor's
 * income — the regression cases below.
 */
describe('billing: Income Read', () => {
  let ctx: CycleContext;
  let assistant: { token: string };
  let admin: { token: string };
  let companyId: string;
  /** The insured invoices of the two doctors' visits. */
  let doctorInvoice: string;
  let otherInvoice: string;
  let seq = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const get = (token: string, url: string) => request(app).get(`/api/v1/${url}`).set(bearer(token));
  const income = (token: string, query = '') => get(token, `billing/provider-income${query}`);
  const receivables = (token: string) => get(token, `insurance-companies/${companyId}/receivables`);

  /** A patient insured with the test company (20 % copay). */
  const insuredPatient = async () => {
    seq += 1;
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-INC-${seq}`, first_name: 'Inc', last_name: `Ome${seq}`, phone: `+9665000073${String(seq).padStart(2, '0')}` },
    });
    const set = await request(app)
      .put(`/api/v1/patients/${patient.id}/coverage`)
      .set(bearer(ctx.ownerToken))
      .send({ file_type: 'insurance', insurance_company_id: companyId, card_expiry: '2099-01-01', copay_pct: 20, national_id: '1000000099', national_id_type: 'national_id' });
    expect(set.status).toBe(200);
    return patient.id;
  };

  /** A completed visit of `doctor` with one 100.00 procedure; its draft is issued by the accountant. */
  const billedVisit = async (doctor: CycleUser, patientId: string) => {
    const visit = await startVisit(app, doctor.token, { patient_id: patientId, chief_complaint: 'Pain' });
    await post(doctor.token, `encounters/${visit.id}/procedures`, { name: 'Crown', unit_price: '100.00' });
    const done = await post(doctor.token, `encounters/${visit.id}/complete`);
    expect(done.status).toBe(200);
    const invoiceId = done.body.data.invoice_id as string;
    expect(invoiceId).toBeTruthy();
    expect((await post(ctx.accountant.token, `invoices/${invoiceId}/issue`)).status).toBe(200);
    return invoiceId;
  };

  /** A user holding only a custom role with the given grants (a provider, so their own income can be read). */
  const customUser = async (slug: string, grants: [resource: string, action: string, scope: 'all' | 'own' | 'summary' | 'financial'][]) => {
    const role = await prisma.role.create({ data: { organization_id: ctx.organizationId, name: slug, slug } });
    for (const [resource, action, scope] of grants) {
      const permission = await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource, action } } });
      await prisma.rolePermission.create({ data: { role_id: role.id, permission_id: permission.id, scope } });
    }
    const email = `${slug}@test.clinic`;
    const user = await prisma.user.create({
      data: {
        organization_id: ctx.organizationId, branch_id: ctx.branchId, email, password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4), first_name: slug, last_name: 'User',
        is_provider: true, user_roles: { create: [{ role_id: role.id }] },
      },
    });
    return { id: user.id, token: await loginAs(app, email) };
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    assistant = await createUserWithRoles(app, ctx, ['assistant']);
    admin = await createUserWithRoles(app, ctx, ['admin']);
    companyId = (await prisma.insuranceCompany.create({ data: { organization_id: ctx.organizationId, name: 'Income Insurer' } })).id;
    doctorInvoice = await billedVisit(ctx.doctor, await insuredPatient());
    otherInvoice = await billedVisit(ctx.otherDoctor, await insuredPatient());
  });
  afterAll(disconnectDb);

  it('refuses the Receptionist all three: provider income, receivables and the insurer-payment list (403)', async () => {
    for (const res of [await income(ctx.receptionist.token), await income(ctx.receptionist.token, `?provider_id=${ctx.doctor.id}`), await receivables(ctx.receptionist.token), await get(ctx.receptionist.token, 'insurer-payments')]) {
      expect(res.status).toBe(403);
      expect(res.body.status).toBe('error');
      expect(res.body.data).toBeUndefined();
    }
  });

  it('refuses the Assistant too, and an anonymous caller is 401', async () => {
    expect((await income(assistant.token)).status).toBe(403);
    expect((await receivables(assistant.token)).status).toBe(403);
    expect((await get(assistant.token, 'insurer-payments')).status).toBe(403);
    expect((await request(app).get('/api/v1/billing/provider-income')).status).toBe(401);
  });

  it('a doctor (a) reads their own income — naming another provider is 403 — with no picker', async () => {
    const own = await income(ctx.doctor.token, `?from=${today()}&to=${today()}`);
    expect(own.status).toBe(200);
    expect((own.body.data as Income).provider?.id).toBe(ctx.doctor.id);
    expect((own.body.data as Income).providers).toEqual([]);
    expect((own.body.data as Income).billed).not.toBe('0.00');
    expect((await income(ctx.doctor.token, `?provider_id=${ctx.doctor.id}`)).status).toBe(200);
    expect((await income(ctx.doctor.token, `?provider_id=${ctx.otherDoctor.id}`)).status).toBe(403);
  });

  it('a doctor (a) sees the receivables of their attributed invoices only, and no insurer-payment rows', async () => {
    const mine = await receivables(ctx.doctor.token);
    expect(mine.status).toBe(200);
    expect((mine.body.data as Receivables).invoices.map((i) => i.id)).toEqual([doctorInvoice]);
    expect(((await receivables(ctx.otherDoctor.token)).body.data as Receivables).invoices.map((i) => i.id)).toEqual([otherInvoice]);
    expect((await post(ctx.accountant.token, 'insurer-payments', { insurance_company_id: companyId, amount: '10.00', payment_date: today(), method: 'bank_transfer', allocations: [{ invoice_id: doctorInvoice, amount: '10.00' }] })).status).toBe(201);
    const list = await get(ctx.doctor.token, 'insurer-payments');
    expect(list.status).toBe(200);
    expect(list.body.data).toMatchObject({ items: [], total: 0 });
  });

  it('the Accountant, the Admin and the Owner read anyone: the picker, any provider, every receivable and insurer payment', async () => {
    for (const token of [ctx.accountant.token, admin.token, ctx.ownerToken]) {
      const res = await income(token, `?provider_id=${ctx.otherDoctor.id}&from=${today()}&to=${today()}`);
      expect(res.status).toBe(200);
      expect((res.body.data as Income).provider?.id).toBe(ctx.otherDoctor.id);
      expect((res.body.data as Income).providers.map((p) => p.id)).toEqual(expect.arrayContaining([ctx.doctor.id, ctx.otherDoctor.id]));
      expect(((await receivables(token)).body.data as Receivables).invoices.map((i) => i.id).sort()).toEqual([doctorInvoice, otherInvoice].sort());
      expect((await get(token, 'insurer-payments')).body.data.total).toBe(1);
    }
  });

  it('a custom role with Income Read (a) never reads another doctor\'s money (the fail-open before 050)', async () => {
    const own = await customUser('income_own', [['income', 'read', 'own']]);
    expect((await income(own.token, `?provider_id=${ctx.doctor.id}`)).status).toBe(403);
    const self = (await income(own.token)).body.data as Income;
    expect(self.provider?.id).toBe(own.id);
    expect(self.providers).toEqual([]);
    expect(((await receivables(own.token)).body.data as Receivables).invoices).toEqual([]);
    expect((await get(own.token, 'insurer-payments')).body.data).toMatchObject({ items: [], total: 0 });
  });

  it('a custom role with Invoices Read alone (no Income Read) is refused the income routes', async () => {
    const desk = await customUser('invoices_only', [['invoices', 'read', 'all']]);
    expect((await income(desk.token)).status).toBe(403);
    expect((await receivables(desk.token)).status).toBe(403);
    expect((await get(desk.token, 'invoices')).status).toBe(200);
  });
});
