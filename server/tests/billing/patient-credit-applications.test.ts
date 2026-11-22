import request from 'supertest';
import app from '../../src/app';
import { bearer, createUserWithRoles } from '../setup/auth';
import { disconnectDb, prisma, resetDb } from '../setup/db';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';

describe('v1.65 rule 49: patient credit applications', () => {
  let ctx: CycleContext;
  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
  });
  afterAll(disconnectDb);

  const post = (path: string, body = {}, token = ctx.accountant.token) =>
    request(app).post(`/api/v1/${path}`).set(bearer(token)).send(body);

  const issued = async (patientId: string) => {
    const made = await post('invoices', {
      patient_id: patientId, items: [{ description: 'Treatment', unit_price: '100.00' }],
    });
    expect(made.status).toBe(201);
    const id = made.body.data.id as string;
    expect((await post(`invoices/${id}/issue`)).status).toBe(200);
    return id;
  };

  it('applies 25 of 30 to another invoice without recording cash and prevents concurrent reuse', async () => {
    const source = await issued(ctx.patientId);
    const target = await issued(ctx.patientId);
    const unrelated = await issued(ctx.otherPatientId);
    expect((await post(`invoices/${source}/payments`, { amount: '115.00', payment_method: 'cash' })).status).toBe(201);
    expect((await post(`invoices/${source}/credit-notes`, { reason: 'Treatment returned', patient_amount: '30.00' })).status).toBe(201);
    expect((await post(`invoices/${target}/payments`, { amount: '90.00', payment_method: 'cash' })).status).toBe(201);

    const apply = (invoiceId: string, key: string) =>
      post(`invoices/${source}/settlements`, {
        source: { kind: 'existing_credit' }, disposition: { kind: 'apply', invoice_id: invoiceId, amount: '25.00' },
      }).set('Idempotency-Key', key);

    expect((await apply(unrelated, 'credit-apply-other')).status).toBe(404);
    const results = await Promise.all([apply(target, 'credit-apply-once'), apply(target, 'credit-apply-race')]);
    expect(results.map((result) => result.status).sort()).toEqual([201, 409]);

    const rows = await prisma.invoice.findMany({ where: { id: { in: [source, target] } }, include: { payments: true } });
    expect(rows.find((row) => row.id === source)?.patient_balance.toString()).toBe('-5');
    const settled = rows.find((row) => row.id === target);
    expect(settled?.patient_balance.toString()).toBe('0');
    expect(settled?.status).toBe('paid');
    expect(rows.flatMap((row) => row.payments.map((payment) => payment.kind))).toEqual(['payment', 'payment']);

    const statement = await request(app).get(`/api/v1/patients/${ctx.patientId}/statement`).set(bearer(ctx.accountant.token));
    expect(statement.status).toBe(200);
    const movements = (statement.body.data.tables as { rows: { credit_applications: { id: string; amount: string }[] }[] }[])
      .flatMap((table) => table.rows.flatMap((row) => row.credit_applications));
    expect(movements).toHaveLength(2);
    expect(movements[0]).toMatchObject({ amount: '25.00', source: { id: source }, target: { id: target } });
    expect(movements[1].id).toBe(movements[0].id);
  });

  it('rejects a target in another branch for a member with only the source branch', async () => {
    const source = await issued(ctx.patientId);
    const target = await issued(ctx.patientId);
    const neighbor = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'Other credit branch', code: 'CB-066' } });
    await prisma.invoice.update({ where: { id: target }, data: { branch_id: neighbor.id } });
    const clerk = await createUserWithRoles(app, ctx, ['receptionist']);
    const role = await prisma.role.create({ data: { organization_id: ctx.organizationId, name: 'Credit clerk', slug: 'credit_clerk' } });
    const permission = await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource: 'invoices', action: 'update' } } });
    await prisma.rolePermission.create({ data: { role_id: role.id, permission_id: permission.id, scope: 'all' } });
    await prisma.userRole.create({ data: { user_id: clerk.userId, role_id: role.id } });
    expect((await post(`invoices/${source}/payments`, { amount: '115.00', payment_method: 'cash' })).status).toBe(201);
    expect((await post(`invoices/${source}/credit-notes`, { reason: 'Treatment returned', patient_amount: '30.00' })).status).toBe(201);
    const apply = (token: string) => post(`invoices/${source}/settlements`, {
      source: { kind: 'existing_credit' }, disposition: { kind: 'apply', invoice_id: target, amount: '25.00' },
    }, token).set('Idempotency-Key', 'credit-apply-branch');
    expect((await apply(clerk.token)).status).toBe(404);
    const outstanding = await request(app).get(`/api/v1/patients/${ctx.patientId}/outstanding`)
      .set(bearer(clerk.token)).query({ settlement_target: true });
    expect(outstanding.status).toBe(200);
    expect(outstanding.body.data.items).not.toContainEqual(expect.objectContaining({ id: target }));
    expect((await apply(ctx.accountant.token)).status).toBe(201);
    // The clerk still sees the movement on their own invoice, without the number of the other branch's invoice.
    const detail = await request(app).get(`/api/v1/invoices/${source}`).set(bearer(clerk.token));
    expect(detail.status).toBe(200);
    expect(detail.body.data.credit_applications).toEqual([expect.objectContaining({
      amount: '25.00', source: expect.objectContaining({ id: source }), target: { id: target, invoice_number: null },
    })]);
  });

  it('shares the credit limit with a competing refund', async () => {
    const source = await issued(ctx.patientId);
    const target = await issued(ctx.patientId);
    const receipt = await post(`invoices/${source}/payments`, { amount: '115.00', payment_method: 'cash' });
    expect(receipt.status).toBe(201);
    expect((await post(`invoices/${source}/credit-notes`, { reason: 'Treatment returned', patient_amount: '30.00' })).status).toBe(201);
    const outcomes = await Promise.all([
      post(`payments/${receipt.body.data.id}/refund`, { amount: '25.00', reason: 'Credit returned' }),
      post(`invoices/${source}/settlements`, {
        source: { kind: 'existing_credit' }, disposition: { kind: 'apply', invoice_id: target, amount: '25.00' },
      }).set('Idempotency-Key', 'credit-apply-versus-refund'),
    ]);
    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual([201, 409]);
    const saved = await prisma.invoice.findUniqueOrThrow({ where: { id: source } });
    expect(saved.patient_balance.toString()).toBe('-5');
  });
});
