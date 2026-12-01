import bcrypt from 'bcryptjs';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { ADMIN_PASSWORD, bearer, loginAs } from '../setup/auth';
import { seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

/**
 * Invoices Read fails closed (as Payments Read did in 050): only a grant of scope `all` reads everyone's invoices and money; any narrower scope - a doctor's `summary`, or
 * `own` written onto a custom role by hand (the role editor offers only `all` and `summary` today) - reads the narrowed answer.
 */
describe('billing: Invoices Read at a narrow scope is never read as everyone\'s', () => {
  let ctx: CycleContext;
  let patientId: string;
  let invoiceId: string;
  let ownReader: { token: string };

  const get = (token: string, url: string) => request(app).get(`/api/v1/${url}`).set(bearer(token));
  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    patientId = (await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-SCOPE-1', first_name: 'Scope', last_name: 'Patient', phone: '+966500009301' } })).id;
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: patientId, chief_complaint: 'Pain' });
    expect((await post(ctx.doctor.token, `encounters/${visit.id}/procedures`, { name: 'Filling', unit_price: '100.00' })).status).toBe(201);
    const done = await post(ctx.doctor.token, `encounters/${visit.id}/complete`);
    expect(done.status).toBe(200);
    invoiceId = done.body.data.invoice_id as string;
    expect((await post(ctx.accountant.token, `invoices/${invoiceId}/issue`)).status).toBe(200);
    expect((await post(ctx.accountant.token, `invoices/${invoiceId}/payments`, { amount: '50.00', payment_method: 'cash' })).status).toBe(201);

    const role = await prisma.role.create({ data: { organization_id: ctx.organizationId, name: 'Own reader', slug: 'own-reader' } });
    const read = await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource: 'invoices', action: 'read' } } });
    await prisma.rolePermission.create({ data: { role_id: role.id, permission_id: read.id, scope: 'own' } });
    const email = 'own-reader-scope@test.clinic';
    await prisma.user.create({
      data: {
        organization_id: ctx.organizationId, branch_id: ctx.branchId, email, password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4), first_name: 'Own', last_name: 'Reader',
        user_roles: { create: [{ role_id: role.id }] },
      },
    });
    ownReader = { token: await loginAs(app, email) };
  });
  afterAll(disconnectDb);

  it('a full Invoices Read (the accountant) is unchanged: the list, the detail with its payments and the outstanding invoices', async () => {
    const list = await get(ctx.accountant.token, `invoices?patient_id=${patientId}`);
    expect(list.status).toBe(200);
    expect(list.body.data.items.map((i: { id: string }) => i.id)).toEqual([invoiceId]);
    const detail = await get(ctx.accountant.token, `invoices/${invoiceId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.payments).toHaveLength(1);
    expect(list.body.data.items[0]).toMatchObject({
      visit_date: detail.body.data.encounter.encounter_date,
      issued_at: detail.body.data.issued_at,
      paid_amount: '50.00',
      latest_collection: {
        id: detail.body.data.payments[0].id,
        number: detail.body.data.payments[0].payment_number,
        recorded_at: detail.body.data.payments[0].created_at,
        collector: { id: detail.body.data.payments[0].received_by },
      },
    });
    const doctorList = await get(ctx.doctor.token, `invoices?patient_id=${patientId}`);
    expect(doctorList.status).toBe(200);
    expect(doctorList.body.data.items[0]).toMatchObject({ id: invoiceId, latest_collection: null });
    const outstanding = await get(ctx.accountant.token, `patients/${patientId}/outstanding`);
    expect(outstanding.status).toBe(200);
    expect(JSON.stringify(outstanding.body)).toContain(invoiceId);
  });

  it('Invoices Read at own lists nothing of another doctor\'s patients, opens no invoice by id, and shows no outstanding invoice', async () => {
    const list = await get(ownReader.token, `invoices?patient_id=${patientId}`);
    expect(list.status).toBe(200);
    expect(list.body.data.items).toEqual([]);
    expect((await get(ownReader.token, `invoices/${invoiceId}`)).status).toBe(404);
    const outstanding = await get(ownReader.token, `patients/${patientId}/outstanding`);
    expect(outstanding.status).toBe(200);
    expect(JSON.stringify(outstanding.body)).not.toContain(invoiceId);
  });
});
