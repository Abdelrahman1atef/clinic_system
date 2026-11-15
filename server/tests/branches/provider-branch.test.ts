import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { msg } from '../setup/i18n';
import { seedCycleContext, today, type CycleContext } from '../cycle/fixtures';

/**
 * The owner's note of 2026-11-13: a visit or a booking names only a provider who works in its branch (their default, an assigned
 * branch in `user_branches`, or a role with `branches:access_all`). The list the pickers read follows the same rule.
 */
describe('providers and branches (owner note 2026-11-13)', () => {
  let ctx: CycleContext;
  let north: string;

  const providersOf = async (branchId: string) =>
    ((await request(app).get(`/api/v1/providers?branch_id=${branchId}`).set(bearer(ctx.ownerToken))).body.data as { id: string }[]).map((p) => p.id);

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    north = (await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'North', name_ar: 'الشمال', code: 'NORTH' } })).id;
    // otherDoctor also works in the north branch; doctor does not.
    await prisma.userBranch.create({ data: { organization_id: ctx.organizationId, user_id: ctx.otherDoctor.id, branch_id: north } });
  });
  afterAll(disconnectDb);

  it('lists the providers assigned to a branch, not only those whose default it is', async () => {
    const list = await providersOf(north);
    expect(list).toContain(ctx.otherDoctor.id);
    expect(list).not.toContain(ctx.doctor.id);
  });

  it('keeps a provider in the list of their default branch', async () => {
    const list = await providersOf(ctx.branchId);
    expect(list).toEqual(expect.arrayContaining([ctx.doctor.id, ctx.otherDoctor.id]));
  });

  it('refuses a booking whose provider does not work in the booking branch (400, field provider_id)', async () => {
    const res = await request(app)
      .post('/api/v1/appointments')
      .set(bearer(ctx.ownerToken))
      .set('X-Branch-Id', north)
      .send({ patient_id: ctx.patientId, provider_id: ctx.doctor.id, date: today(), start_time: '10:00', duration: 30 });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain(msg('errors.provider_not_in_branch'));
  });
});
