import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider, nextDate } from '../setup/scheduling';
import { addDays } from '../../src/shared/time';
import { msg } from '../setup/i18n';

/** Spec §8 calendar views + §20 qualifier (a) (US3), waitlist (US4), §6 provider schedules (US5). */
describe('appointments: calendar, waitlist, providers', () => {
  let ctx: SeededContext;
  let token: string;
  let drA: { id: string; token: string };
  let drB: { id: string; token: string };
  let patientId: string;
  let room1Id: string;
  const sunday = nextDate(0);
  // The Tuesday of the same week — nextDate(2) lands *before* nextDate(0) when the suite runs on a Sunday or Monday.
  const tuesday = (() => {
    const d = new Date(`${sunday}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 2);
    return d.toISOString().slice(0, 10);
  })();

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    const seeded = await seedBranchCalendar(ctx);
    patientId = seeded.patient.id;
    room1Id = seeded.room1.id;
    drA = await seedProvider(app, ctx);
    drB = await seedProvider(app, ctx);
    const book = (provider_id: string, date: string, start_time: string, room_id?: string) =>
      request(app).post('/api/v1/appointments').set(bearer(token)).send({ patient_id: patientId, provider_id, date, start_time, room_id });
    expect((await book(drA.id, sunday, '09:00', room1Id)).status).toBe(201);
    expect((await book(drA.id, sunday, '10:00')).status).toBe(201);
    expect((await book(drB.id, sunday, '09:00')).status).toBe(201);
    expect((await book(drA.id, tuesday, '11:00')).status).toBe(201);
  });
  afterAll(disconnectDb);

  describe('calendar (spec §8 Calendar Views)', () => {
    it('groups a day by provider or by room', async () => {
      const byProvider = await request(app).get(`/api/v1/appointments/calendar?view=day&date=${sunday}`).set(bearer(token));
      expect(byProvider.status).toBe(200);
      expect(byProvider.body.data).toMatchObject({ view: 'day', from: sunday, to: sunday, days: [sunday], group_by: 'provider', total: 3 });
      const groups = byProvider.body.data.groups as { key: string; label: string; items: unknown[] }[];
      expect(groups.map((g) => [g.key, g.items.length]).sort()).toEqual([[drA.id, 2], [drB.id, 1]].sort());
      expect(groups[0].label).toBe('Dina Doctor');

      const byRoom = await request(app).get(`/api/v1/appointments/calendar?view=day&date=${sunday}&group_by=room`).set(bearer(token));
      const roomGroups = byRoom.body.data.groups as { key: string; label: string; items: unknown[] }[];
      expect(roomGroups.find((g) => g.key === room1Id)).toMatchObject({ label: 'Chair 1' });
      expect(roomGroups.find((g) => g.key === 'unassigned')?.items).toHaveLength(2);
    });

    it('returns the seven days of the week for one provider', async () => {
      const res = await request(app).get(`/api/v1/appointments/calendar?view=week&date=${tuesday}&provider_id=${drA.id}`).set(bearer(token));
      expect(res.status).toBe(200);
      expect(res.body.data.days).toHaveLength(7);
      // Owner decision 2026-12-22: the week starts on the clinic's first day of the week — Saturday by default — so the
      // seven days run from the Saturday before this Sunday.
      expect(res.body.data.days[0]).toBe(addDays(sunday, -1));
      expect(res.body.data.days).toContain(sunday);
      expect(res.body.data.total).toBe(3);
      expect(res.body.data.groups).toHaveLength(1);
    });

    it('lists with filters and pagination', async () => {
      const all = await request(app).get(`/api/v1/appointments?from=${sunday}&to=${tuesday}`).set(bearer(token));
      expect(all.body.data.total).toBe(4);
      const paged = await request(app).get(`/api/v1/appointments?from=${sunday}&to=${tuesday}&take=2&skip=1`).set(bearer(token));
      expect(paged.body.data.items).toHaveLength(2);
      const byStatus = await request(app).get(`/api/v1/appointments?date=${sunday}&status=cancelled`).set(bearer(token));
      expect(byStatus.body.data.total).toBe(0);
      const byRoom = await request(app).get(`/api/v1/appointments?date=${sunday}&room_id=${room1Id}`).set(bearer(token));
      expect(byRoom.body.data.total).toBe(1);
      const invalid = await request(app).get('/api/v1/appointments?date=today&status=partying').set(bearer(token));
      expect(invalid.status).toBe(400);
    });

    it('restricts doctors to their own appointments (§20 qualifier a)', async () => {
      const mine = await request(app).get(`/api/v1/appointments?date=${sunday}`).set(bearer(drA.token));
      expect(mine.body.data.total).toBe(2);
      expect(mine.body.data.items.every((a: { provider_id: string }) => a.provider_id === drA.id)).toBe(true);

      const filteredAway = await request(app).get(`/api/v1/appointments?date=${sunday}&provider_id=${drB.id}`).set(bearer(drA.token));
      expect(filteredAway.body.data.total).toBe(2); // the filter cannot widen the scope

      const cal = await request(app).get(`/api/v1/appointments/calendar?view=day&date=${sunday}`).set(bearer(drA.token));
      expect(cal.body.data.groups).toHaveLength(1);
      expect(cal.body.data.groups[0].key).toBe(drA.id);

      const others = await request(app).get(`/api/v1/appointments?date=${sunday}`).set(bearer(token));
      const foreign = others.body.data.items.find((a: { provider_id: string }) => a.provider_id === drB.id);
      expect((await request(app).get(`/api/v1/appointments/${foreign.id}`).set(bearer(drA.token))).status).toBe(404);
      expect((await request(app).post(`/api/v1/appointments/${foreign.id}/check-in`).set(bearer(drA.token))).status).toBe(404);
      expect((await request(app).get(`/api/v1/appointments/${foreign.id}`).set(bearer(drB.token))).status).toBe(200);
    });

    it('applies the §20 permissions to the front desk and accountants', async () => {
      const receptionist = await createUserWithRoles(app, ctx, ['receptionist']);
      const accountant = await createUserWithRoles(app, ctx, ['accountant']);
      expect((await request(app).get(`/api/v1/appointments?date=${sunday}`).set(bearer(receptionist.token))).body.data.total).toBe(3);
      expect((await request(app).get(`/api/v1/appointments?date=${sunday}`).set(bearer(accountant.token))).status).toBe(403);
      expect((await request(app).get(`/api/v1/appointments/slots?provider_id=${drA.id}&date=${sunday}`).set(bearer(accountant.token))).status).toBe(403);
    });
  });

  describe('waitlist (spec §8, §18)', () => {
    it('adds, lists, transitions, expires and removes entries', async () => {
      const created = await request(app).post('/api/v1/waitlist').set(bearer(token)).send({ patient_id: patientId, provider_id: drA.id, preferred_date: tuesday, preferred_time: 'morning', notes: 'ASAP' });
      expect(created.status).toBe(201);
      expect(created.body.message).toBe(msg('messages.waitlist_added'));
      expect(created.body.data).toMatchObject({ status: 'waiting', priority: 0, preferred_time: 'morning', patient: { first_name: 'Sara' }, provider: { first_name: 'Dina' } });

      const contacted = await request(app).put(`/api/v1/waitlist/${created.body.data.id}`).set(bearer(token)).send({ status: 'contacted', priority: 5 });
      expect(contacted.status).toBe(200);
      expect(contacted.body.data).toMatchObject({ status: 'contacted', priority: 5 });

      const booked = await request(app).put(`/api/v1/waitlist/${created.body.data.id}`).set(bearer(token)).send({ status: 'booked' });
      expect(booked.body.data.status).toBe('booked');
      const backwards = await request(app).put(`/api/v1/waitlist/${created.body.data.id}`).set(bearer(token)).send({ status: 'waiting' });
      expect(backwards.status).toBe(409);

      const past = await prisma.waitlistEntry.create({ data: { branch_id: ctx.branchId, patient_id: patientId, preferred_date: new Date('2020-01-01T00:00:00.000Z') } });
      const list = await request(app).get('/api/v1/waitlist').set(bearer(token));
      expect(list.status).toBe(200);
      expect(list.body.data.find((e: { id: string }) => e.id === past.id).status).toBe('expired');
      expect(list.body.data[0].priority).toBeGreaterThanOrEqual(list.body.data[list.body.data.length - 1].priority);

      const onlyWaiting = await request(app).get('/api/v1/waitlist?status=waiting').set(bearer(token));
      expect(onlyWaiting.body.data.every((e: { status: string }) => e.status === 'waiting')).toBe(true);

      expect((await request(app).delete(`/api/v1/waitlist/${past.id}`).set(bearer(token))).status).toBe(200);
      expect((await request(app).delete(`/api/v1/waitlist/${past.id}`).set(bearer(token))).status).toBe(404);

      const invalid = await request(app).post('/api/v1/waitlist').set(bearer(token)).send({ patient_id: patientId, preferred_time: 'night', preferred_date: 'soon' });
      expect(invalid.status).toBe(400);
    });
  });

  describe('providers (spec §6)', () => {
    it('lists active providers and reads a schedule', async () => {
      const list = await request(app).get('/api/v1/providers').set(bearer(token));
      expect(list.status).toBe(200);
      expect(list.body.data.map((p: { id: string }) => p.id).sort()).toEqual([drA.id, drB.id].sort());
      const schedule = await request(app).get(`/api/v1/providers/${drA.id}/schedule`).set(bearer(token));
      expect(schedule.body.data).toHaveLength(5);
      expect(schedule.body.data[0]).toMatchObject({ day_of_week: 0, start_time: '09:00', end_time: '12:00', slot_duration: 30 });
    });

    it('replaces a schedule, enforcing branch hours and no overlaps; providers may edit their own', async () => {
      const outside = await request(app).put(`/api/v1/providers/${drB.id}/schedule`).set(bearer(token)).send({ entries: [{ day_of_week: 0, start_time: '08:00', end_time: '12:00' }] });
      expect(outside.status).toBe(400);
      expect((outside.body.error as { field: string; message: string }[])[0]).toMatchObject({ field: 'entries[0].start_time', message: msg('errors.schedule_outside_hours') });

      const overlap = await request(app).put(`/api/v1/providers/${drB.id}/schedule`).set(bearer(token)).send({ entries: [{ day_of_week: 0, start_time: '09:00', end_time: '12:00' }, { day_of_week: 0, start_time: '11:00', end_time: '13:00' }] });
      expect(overlap.status).toBe(400);

      const ok = await request(app).put(`/api/v1/providers/${drB.id}/schedule`).set(bearer(token)).send({ entries: [{ day_of_week: 0, start_time: '14:00', end_time: '17:00', slot_duration: 20 }, { day_of_week: 6, start_time: '10:00', end_time: '12:00' }] });
      expect(ok.status).toBe(200);
      expect(ok.body.message).toBe(msg('messages.schedule_updated'));
      expect(ok.body.data).toHaveLength(2);

      const slots = await request(app).get(`/api/v1/appointments/slots?provider_id=${drB.id}&date=${sunday}`).set(bearer(token));
      expect(slots.body.data.step).toBe(20);
      expect(slots.body.data.slots[0].start_time).toBe('14:00');

      // a doctor may set their own schedule but not a colleague's
      const own = await request(app).put(`/api/v1/providers/${drA.id}/schedule`).set(bearer(drA.token)).send({ entries: [{ day_of_week: 1, start_time: '09:00', end_time: '11:00' }] });
      expect(own.status).toBe(200);
      const colleague = await request(app).put(`/api/v1/providers/${drB.id}/schedule`).set(bearer(drA.token)).send({ entries: [] });
      expect(colleague.status).toBe(403);
    });
  });
});
