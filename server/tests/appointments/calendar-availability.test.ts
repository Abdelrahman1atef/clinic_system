import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider, nextDate } from '../setup/scheduling';
import { addDays } from '../../src/shared/time';

interface Availability { date: string; holiday: string | null; open: { start_time: string; end_time: string }[]; providers: Record<string, { start_time: string; end_time: string }[]> }
interface Group { key: string; label: string; items: unknown[] }

/** 015 R7 / spec §8 "Calendar Views" availability (S007-3, FR-002). */
describe('appointments: calendar availability', () => {
  let ctx: SeededContext;
  let token: string;
  let drA: { id: string; token: string };
  let drB: { id: string; token: string };
  let bare: { id: string; token: string };
  let room1Id: string;
  let room2Id: string;
  const sunday = nextDate(0, 3);
  const monday = addDays(sunday, 1);

  const calendar = (query: string, as = token) => request(app).get(`/api/v1/appointments/calendar?${query}`).set(bearer(as));

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    const seeded = await seedBranchCalendar(ctx);
    room1Id = seeded.room1.id;
    room2Id = seeded.room2.id;
    drA = await seedProvider(app, ctx);
    drB = await seedProvider(app, ctx);
    bare = await seedProvider(app, ctx, { schedule: false });
    // drB works Sundays 14:00-17:00 only.
    await prisma.providerSchedule.deleteMany({ where: { user_id: drB.id } });
    await prisma.providerSchedule.create({ data: { user_id: drB.id, branch_id: ctx.branchId, day_of_week: 0, start_time: '14:00', end_time: '17:00', slot_duration: 30 } });
  });
  afterAll(disconnectDb);

  it('lists every working provider of an empty day with their intervals', async () => {
    const res = await calendar(`view=day&date=${sunday}`);
    expect(res.status).toBe(200);
    const groups = res.body.data.groups as Group[];
    expect(groups.map((g) => g.key).sort()).toEqual([drA.id, drB.id, bare.id].sort());
    expect(groups.every((g) => g.items.length === 0)).toBe(true);
    const [day] = res.body.data.availability as Availability[];
    expect(day.date).toBe(sunday);
    expect(day.holiday).toBeNull();
    expect(day.open).toEqual([{ start_time: '09:00', end_time: '13:00' }, { start_time: '14:00', end_time: '17:00' }]);
    expect(day.providers[drA.id]).toEqual([{ start_time: '09:00', end_time: '12:00' }]);
    expect(day.providers[drB.id]).toEqual([{ start_time: '14:00', end_time: '17:00' }]);
  });

  it('gives a provider without a schedule the branch open time minus the break', async () => {
    const [day] = (await calendar(`view=day&date=${sunday}`)).body.data.availability as Availability[];
    expect(day.providers[bare.id]).toEqual([{ start_time: '09:00', end_time: '13:00' }, { start_time: '14:00', end_time: '17:00' }]);
  });

  it('omits providers who do not work that day but keeps those with appointments', async () => {
    // Friday: the branch is closed and nobody works.
    const friday = nextDate(5, 3);
    expect(((await calendar(`view=day&date=${friday}`)).body.data.groups as Group[])).toHaveLength(0);
    const patient = await prisma.patient.findFirstOrThrow({ where: { branch_id: ctx.branchId } });
    await prisma.appointment.create({
      data: {
        branch_id: ctx.branchId, patient_id: patient.id, provider_id: drA.id, appointment_number: 'APT-CAL-1', date: new Date(`${friday}T00:00:00.000Z`),
        start_time: '10:00', end_time: '10:30', duration: 30, created_by: ctx.userId,
      },
    });
    expect(((await calendar(`view=day&date=${friday}`)).body.data.groups as Group[]).map((g) => g.key)).toEqual([drA.id]);
  });

  it('marks a holiday with its name and no intervals', async () => {
    await prisma.holiday.create({ data: { branch_id: ctx.branchId, name: 'Eid', date: new Date(`${monday}T00:00:00.000Z`) } });
    const res = await calendar(`view=day&date=${monday}`);
    const [day] = res.body.data.availability as Availability[];
    expect(day).toMatchObject({ date: monday, holiday: 'Eid', open: [] });
    expect(res.body.data.groups).toEqual([]); // nobody can be booked on a holiday
  });

  it('shows a doctor (scope own) only their own column, and honours the provider filter', async () => {
    const own = await calendar(`view=day&date=${sunday}`, drA.token);
    expect((own.body.data.groups as Group[]).map((g) => g.key)).toEqual([drA.id]);
    expect(Object.keys((own.body.data.availability as Availability[])[0].providers)).toEqual([drA.id]);
    const filtered = await calendar(`view=day&date=${sunday}&provider_id=${drB.id}`);
    expect((filtered.body.data.groups as Group[]).map((g) => g.key)).toEqual([drB.id]);
  });

  it('lists every active room when grouping by room, sorted by name', async () => {
    const res = await calendar(`view=day&date=${sunday}&group_by=room`);
    const groups = res.body.data.groups as Group[];
    expect(groups.map((g) => g.key)).toEqual([room1Id, room2Id]);
    expect(groups.map((g) => g.label)).toEqual(['Chair 1', 'Surgery']);
    expect((res.body.data.availability as Availability[])[0].open.length).toBe(2);
  });

  it('returns seven availability entries for the one provider of a week', async () => {
    const res = await calendar(`view=week&date=${sunday}&provider_id=${drA.id}`);
    const entries = res.body.data.availability as Availability[];
    expect(entries).toHaveLength(7);
    expect(entries.map((e) => e.date)).toEqual(res.body.data.days);
    // The provider's Sunday hours, whichever column the week puts them in.
    expect((entries.find((e) => e.date === sunday) as Availability).providers[drA.id]).toEqual([{ start_time: '09:00', end_time: '12:00' }]);
    expect((res.body.data.groups as Group[]).map((g) => g.key)).toEqual([drA.id]);
  });

  // Owner decision 2026-12-22: the clinic's working week starts on Saturday, so the week view's first column is Saturday.
  it('shows the week from the clinic\'s first day of the week (Saturday by default)', async () => {
    const res = await calendar(`view=week&date=${sunday}&provider_id=${drA.id}`);
    const saturday = addDays(sunday, -1);
    expect(res.body.data.from).toBe(saturday);
    expect(res.body.data.to).toBe(addDays(saturday, 6));
    expect((res.body.data.days as string[])[0]).toBe(saturday);
    expect((res.body.data.availability as Availability[])[0].date).toBe(saturday);
  });

  it('shows the week from Sunday once the clinic says its week starts on Sunday', async () => {
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { week_starts_on: 0 } });
    try {
      const res = await calendar(`view=week&date=${sunday}&provider_id=${drA.id}`);
      expect(res.body.data.from).toBe(sunday);
      expect((res.body.data.days as string[])[0]).toBe(sunday);
    } finally {
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { week_starts_on: 6 } });
    }
  });
});
