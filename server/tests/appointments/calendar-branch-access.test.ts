import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { createAppointment, seedCycleContext, today, type CycleContext } from '../cycle/fixtures';

/**
 * Owner's report 2026-11-23 (047, MVP v1.45 §6 rule 35): a doctor who works in a second branch through their assigned branches
 * (`user_branches`) is offered by booking there, so the second branch's calendar and Today board must list them too — not only
 * the doctors whose default branch it is or who have a schedule there.
 */
describe('appointments: a doctor assigned to a second branch is a column there', () => {
  let ctx: CycleContext;
  let second: { id: string };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    second = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'Second branch', code: 'BR-2' } });
    await prisma.workingHours.createMany({
      data: [0, 1, 2, 3, 4, 5, 6].map((day_of_week) => ({ branch_id: second.id, day_of_week, start_time: '00:00', end_time: '23:59', is_open: true })),
    });
    // The fixture doctor: default branch the first one, assigned to the second one as well; no schedule anywhere.
    await prisma.providerSchedule.deleteMany({ where: { user_id: ctx.doctor.id } });
    await prisma.userBranch.create({ data: { organization_id: ctx.organizationId, user_id: ctx.doctor.id, branch_id: second.id } });
  });
  afterAll(disconnectDb);

  const asSecondBranch = (path: string) => request(app).get(`/api/v1/${path}`).set(bearer(ctx.ownerToken)).set('X-Branch-Id', second.id);

  it('the booking list, the calendar columns and the Today board all name the assigned doctor', async () => {
    const providers = await asSecondBranch(`providers?branch_id=${second.id}`);
    expect(providers.status).toBe(200);
    expect((providers.body.data as { id: string }[]).map((p) => p.id)).toContain(ctx.doctor.id);

    const calendar = await asSecondBranch(`appointments/calendar?view=day&date=${today()}&branch_id=${second.id}`);
    expect(calendar.status).toBe(200);
    expect((calendar.body.data.groups as { key: string }[]).map((g) => g.key)).toContain(ctx.doctor.id);

    const board = await asSecondBranch(`appointments/today?branch_id=${second.id}`);
    expect(board.status).toBe(200);
    expect((board.body.data.providers as { id: string }[]).map((p) => p.id)).toContain(ctx.doctor.id);
  });

  it('the Today board names the doctor\'s usual room only when it is in that branch', async () => {
    const firstRoom = await prisma.room.create({ data: { branch_id: ctx.branchId, name: 'First branch room' } });
    const secondRoom = await prisma.room.create({ data: { branch_id: second.id, name: 'Second branch room' } });
    await createAppointment(ctx, { branchId: second.id, status: 'scheduled', startTime: '10:00' });
    const usualRoom = async () => {
      const board = await asSecondBranch(`appointments/today?branch_id=${second.id}`);
      expect(board.status).toBe(200);
      const card = (board.body.data.cards as { provider: { id: string; default_room: { name: string } | null } }[]).find((c) => c.provider.id === ctx.doctor.id);
      return card?.provider.default_room ?? null;
    };
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { default_room_id: firstRoom.id } });
    expect(await usualRoom()).toBeNull();
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { default_room_id: secondRoom.id } });
    expect(await usualRoom()).toEqual({ id: secondRoom.id, name: 'Second branch room' });
  });

  it('a doctor of another branch only is still not a column', async () => {
    const calendar = await asSecondBranch(`appointments/calendar?view=day&date=${today()}&branch_id=${second.id}`);
    expect((calendar.body.data.groups as { key: string }[]).map((g) => g.key)).not.toContain(ctx.otherDoctor.id);
  });
});
