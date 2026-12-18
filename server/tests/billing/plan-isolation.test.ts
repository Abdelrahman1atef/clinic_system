import bcrypt from 'bcryptjs';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { ADMIN_PASSWORD, bearer, loginAs, provisionRoles, setUpBilling } from '../setup/auth';
import { createAppointment, seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';

/**
 * Owner review 2026-10-31 (data isolation between clinics): the endpoints 056 and 057 add - the plan's agreement and bills, its session count,
 * a visit's classification - answer "not found" to another clinic's owner holding this clinic's ids, and nothing of the plan changes.
 */
describe('plan agreement, sessions and classification: two-clinic isolation (056, 057)', () => {
  let ctx: CycleContext;
  let tokenB: string;
  let planId: string;
  let phaseId: string;
  let encounterId: string;

  const as = (token: string) => ({
    get: (url: string) => request(app).get(`/api/v1/${url}`).set(bearer(token)),
    put: (url: string, body: object = {}) => request(app).put(`/api/v1/${url}`).set(bearer(token)).send(body),
    post: (url: string, body: object = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body),
  });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    const email = 'owner-b@isolation.test';
    const organization = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Isolation B', email, phone: '+966500000002', ...setUpBilling() } });
    const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main B', code: 'M-B', is_main: true } });
    const roles = await provisionRoles(organization.id);
    await prisma.user.create({
      data: {
        organization_id: organization.id, branch_id: branch.id, email, password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
        first_name: 'OwnerB', last_name: 'User', user_roles: { create: [{ role_id: roles.owner }] },
      },
    });
    tokenB = await loginAs(app, email);

    const service = await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Crown', duration: 60, default_price: 350, dental_kind: 'crown' } });
    const doctor = as(ctx.doctor.token);
    planId = (await doctor.post('treatment-plans', { patient_id: ctx.patientId, title: 'Crowns' })).body.data.id;
    phaseId = (await doctor.post(`treatment-plans/${planId}/phases`, { name: 'Prepare' })).body.data.id;
    await doctor.post(`treatment-phases/${phaseId}/procedures`, { service_id: service.id });
    await doctor.post(`treatment-plans/${planId}/present`);
    const accepted = await doctor.post(`treatment-plans/${planId}/accept`, { acknowledgment_method: 'verbal', pricing_mode: 'fixed_plan', billing_schedule: 'by_phase', agreed_total: '1000' });
    expect(accepted.status).toBe(200);
    const apt = await createAppointment(ctx, { status: 'checked_in' });
    encounterId = (await startVisit(app, ctx.doctor.token, { appointment_id: apt.id, chief_complaint: 'Pain' })).id;
  });
  afterAll(disconnectDb);

  it("B's owner cannot read, accept, bill or change the session count of A's plan", async () => {
    const before = {
      agreements: await prisma.planAgreement.count({ where: { treatment_plan_id: planId } }),
      invoices: await prisma.invoice.count({ where: { treatment_plan_id: planId } }),
      plan: await prisma.treatmentPlan.findUniqueOrThrow({ where: { id: planId } }),
    };
    const b = as(tokenB);
    expect((await b.get(`treatment-plans/${planId}/invoices`)).status).toBe(404);
    expect((await b.post(`treatment-plans/${planId}/invoices`, { scope: 'phase', phase_id: phaseId })).status).toBe(404);
    expect((await b.post(`treatment-plans/${planId}/accept`, { acknowledgment_method: 'verbal', pricing_mode: 'fixed_plan', billing_schedule: 'full', agreed_total: '1' })).status).toBe(404);
    expect((await b.put(`treatment-plans/${planId}/sessions`, { expected_session_count: 5, reason: 'Not yours' })).status).toBe(404);
    expect(await prisma.planAgreement.count({ where: { treatment_plan_id: planId } })).toBe(before.agreements);
    expect(await prisma.invoice.count({ where: { treatment_plan_id: planId } })).toBe(before.invoices);
    const after = await prisma.treatmentPlan.findUniqueOrThrow({ where: { id: planId } });
    expect(after.updated_at).toEqual(before.plan.updated_at);
  });

  it("B's owner cannot classify A's visit into A's plan, and A's owner still reads it", async () => {
    const b = as(tokenB);
    expect((await b.put(`encounters/${encounterId}/classification`, { as: 'treatment_session', treatment_plan_id: planId })).status).toBe(404);
    const row = await prisma.encounter.findUniqueOrThrow({ where: { id: encounterId } });
    expect(row.treatment_plan_id).toBeNull();
    expect((await as(ctx.ownerToken).get(`treatment-plans/${planId}/invoices`)).status).toBe(200);
  });
});
