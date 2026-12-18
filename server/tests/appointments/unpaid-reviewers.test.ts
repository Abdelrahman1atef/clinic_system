import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { createAppointment, seedCycleContext } from '../cycle/fixtures';
import { settleAppointmentEvents } from '../../src/shared/appointment-events';

describe('unpaid admission management notifications', () => {
  beforeAll(resetDb);
  afterAll(disconnectDb);

  it('notifies local active managers and the doctor, excluding another branch, inactive staff and another clinic', async () => {
    const ctx = await seedCycleContext(app);
    await prisma.rolePermission.deleteMany({ where: { role_id: ctx.roles.admin, permission: { resource: 'branches', action: 'access_all' } } });
    const otherBranch = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'Other branch', code: 'OTHER' } });
    let seq = 0;
    const manager = (organization_id: string, branch_id: string, role_id: string, status: 'active' | 'inactive' = 'active') =>
      prisma.user.create({ data: {
        organization_id, branch_id, status, email: `manager-${++seq}@test.clinic`, password_hash: 'unused',
        first_name: 'Manager', last_name: String(seq), user_roles: { create: { role_id } },
      } });
    const local = await manager(ctx.organizationId, ctx.branchId, ctx.roles.admin);
    await manager(ctx.organizationId, otherBranch.id, ctx.roles.admin);
    await manager(ctx.organizationId, ctx.branchId, ctx.roles.admin, 'inactive');
    const otherOrg = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Other clinic' } });
    const foreignBranch = await prisma.branch.create({ data: { organization_id: otherOrg.id, name: 'Main', code: 'MAIN' } });
    const foreignRole = await prisma.role.create({ data: { organization_id: otherOrg.id, name: 'Owner', slug: 'owner', is_system: true } });
    const foreign = await manager(otherOrg.id, foreignBranch.id, foreignRole.id);
    const appointment = await createAppointment(ctx, { status: 'awaiting_payment', checkInTime: new Date() });
    expect((await request(app).post(`/api/v1/appointments/${appointment.id}/admit-unpaid`).set(bearer(ctx.receptionist.token)).send({ reason: 'Will pay after consultation' })).status).toBe(200);
    await settleAppointmentEvents();
    const notices = await prisma.notification.findMany({ where: { event_key: { startsWith: `unpaid-admission:${appointment.id}:` } } });
    expect(notices.map((n) => n.user_id).sort()).toEqual([ctx.userId, ctx.doctor.id, local.id].sort());
    expect(notices.every((n) => n.organization_id === ctx.organizationId)).toBe(true);
    expect((await request(app).get(`/api/v1/appointments/${appointment.id}`).set(bearer(ctx.receptionist.token))).status).toBe(200);
    expect(await prisma.notification.count({ where: { user_id: foreign.id } })).toBe(0);
  });
});
