import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, SeededContext } from '../setup/auth';
import { msg, msgWith, field } from '../setup/i18n';
import { startAudit, waitForAudit } from '../setup/audit';
import { seedProvider, nextDate } from '../setup/scheduling';

const fields = (res: request.Response) => (res.body.error as { field: string; message: string }[]).map((e) => e.field);

/** Spec §5 Module 1 — rooms, working hours, holidays (US1) and branch integrity rules (US2). */
describe('branch settings', () => {
  let ctx: SeededContext;
  let token: string;
  let base: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    base = `/api/v1/branches/${ctx.branchId}`;
  });
  afterAll(disconnectDb);

  describe('rooms', () => {
    it('creates, lists, updates and soft-deletes rooms with unique codes per branch', async () => {
      const created = await request(app).post(`${base}/rooms`).set(bearer(token)).send({ name: 'Chair 1', code: 'C1', type: 'exam', capacity: 1 });
      expect(created.status).toBe(201);
      expect(created.body.message).toBe(msg('messages.room_created'));
      expect(created.body.data).toMatchObject({ name: 'Chair 1', code: 'C1', type: 'exam', capacity: 1, status: 'active', branch_id: ctx.branchId });

      const duplicate = await request(app).post(`${base}/rooms`).set(bearer(token)).send({ name: 'Chair 2', code: 'C1' });
      expect(duplicate.status).toBe(409);
      expect(duplicate.body.message).toBe(msg('errors.room_code_taken'));

      const second = await request(app).post(`${base}/rooms`).set(bearer(token)).send({ name: 'Surgery', type: 'procedure', capacity: 2 });
      expect(second.status).toBe(201);

      const list = await request(app).get(`${base}/rooms`).set(bearer(token));
      expect(list.body.data.map((r: { name: string }) => r.name).sort()).toEqual(['Chair 1', 'Surgery']);

      const updated = await request(app).put(`/api/v1/rooms/${created.body.data.id}`).set(bearer(token)).send({ status: 'maintenance', notes: 'Compressor' });
      expect(updated.status).toBe(200);
      expect(updated.body.data.status).toBe('maintenance');

      const removed = await request(app).delete(`/api/v1/rooms/${second.body.data.id}`).set(bearer(token));
      expect(removed.status).toBe(200);
      expect(removed.body.data.status).toBe('inactive');
      const visible = await request(app).get(`${base}/rooms`).set(bearer(token));
      expect(visible.body.data.map((r: { name: string }) => r.name)).toEqual(['Chair 1']);
      const all = await request(app).get(`${base}/rooms?include_inactive=true`).set(bearer(token));
      expect(all.body.data).toHaveLength(2);
    });

    it('names the inactive room behind a code clash and reactivates it with its code (013 B006-3)', async () => {
      const room = await request(app).post(`${base}/rooms`).set(bearer(token)).send({ name: 'Spare chair', code: 'S1' });
      expect(room.status).toBe(201);
      expect((await request(app).delete(`/api/v1/rooms/${room.body.data.id}`).set(bearer(token))).status).toBe(200);

      const again = await request(app).post(`${base}/rooms`).set(bearer(token)).send({ name: 'Spare chair', code: 'S1' });
      expect(again.status).toBe(409);
      expect(again.body.message).toBe(msg('errors.room_code_inactive'));

      const reactivated = await request(app).put(`/api/v1/rooms/${room.body.data.id}`).set(bearer(token)).send({ status: 'active' });
      expect(reactivated.status).toBe(200);
      expect(reactivated.body.data).toMatchObject({ status: 'active', code: 'S1' });
    });

    it('validates rooms', async () => {
      const res = await request(app).post(`${base}/rooms`).set(bearer(token)).send({ name: '', type: 'lounge', capacity: 0, status: 'closed' });
      expect(res.status).toBe(400);
      expect(fields(res).sort()).toEqual(['capacity', 'name', 'status', 'type']);
    });

    it('hides rooms of other organisations', async () => {
      const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other' } });
      const branch = await prisma.branch.create({ data: { organization_id: other.id, name: 'B', code: 'B' } });
      const room = await prisma.room.create({ data: { branch_id: branch.id, name: 'Foreign' } });
      expect((await request(app).get(`/api/v1/branches/${branch.id}/rooms`).set(bearer(token))).status).toBe(404);
      expect((await request(app).put(`/api/v1/rooms/${room.id}`).set(bearer(token)).send({ name: 'x' })).status).toBe(404);
    });
  });

  describe('working hours', () => {
    it('stores ranges per weekday and rejects overlaps, bad orders and breaks outside the range', async () => {
      const morning = await request(app)
        .post(`${base}/working-hours`)
        .set(bearer(token))
        .send({ day_of_week: 0, start_time: '09:00', end_time: '13:00', break_start: '11:00', break_end: '11:30' });
      expect(morning.status).toBe(201);
      expect(morning.body.message).toBe(msg('messages.working_hours_created'));

      const overlap = await request(app).post(`${base}/working-hours`).set(bearer(token)).send({ day_of_week: 0, start_time: '12:00', end_time: '17:00' });
      expect(overlap.status).toBe(400);
      expect(overlap.body.error).toEqual([{ field: 'start_time', message: msg('errors.hours_overlap') }]);

      const touching = await request(app).post(`${base}/working-hours`).set(bearer(token)).send({ day_of_week: 0, start_time: '13:00', end_time: '17:00' });
      expect(touching.status).toBe(201);

      const otherDay = await request(app).post(`${base}/working-hours`).set(bearer(token)).send({ day_of_week: 1, start_time: '12:00', end_time: '17:00' });
      expect(otherDay.status).toBe(201);

      const reversed = await request(app).post(`${base}/working-hours`).set(bearer(token)).send({ day_of_week: 2, start_time: '17:00', end_time: '09:00' });
      expect(reversed.status).toBe(400);
      expect(reversed.body.error).toEqual([{ field: 'end_time', message: msgWith('validation.time_order', { field: field('end_time') }) }]);

      const breakOutside = await request(app)
        .post(`${base}/working-hours`)
        .set(bearer(token))
        .send({ day_of_week: 2, start_time: '09:00', end_time: '13:00', break_start: '08:30', break_end: '09:30' });
      expect(breakOutside.status).toBe(400);
      expect(breakOutside.body.error[0].field).toBe('break_start');

      const halfBreak = await request(app).post(`${base}/working-hours`).set(bearer(token)).send({ day_of_week: 2, start_time: '09:00', end_time: '13:00', break_start: '10:00' });
      expect(halfBreak.status).toBe(400);
      expect(halfBreak.body.error[0].field).toBe('break_end');

      const badFormat = await request(app).post(`${base}/working-hours`).set(bearer(token)).send({ day_of_week: 9, start_time: '9am', end_time: '25:00' });
      expect(badFormat.status).toBe(400);
      expect(fields(badFormat).sort()).toEqual(['day_of_week', 'end_time', 'start_time']);

      const list = await request(app).get(`${base}/working-hours`).set(bearer(token));
      expect(list.body.data.map((h: { day_of_week: number; start_time: string }) => `${h.day_of_week} ${h.start_time}`)).toEqual(['0 09:00', '0 13:00', '1 12:00']);

      // update keeps validating against the other ranges of the day
      const clash = await request(app).put(`/api/v1/working-hours/${touching.body.data.id}`).set(bearer(token)).send({ start_time: '12:30' });
      expect(clash.status).toBe(400);
      const ok = await request(app).put(`/api/v1/working-hours/${touching.body.data.id}`).set(bearer(token)).send({ end_time: '18:00' });
      expect(ok.status).toBe(200);
      expect(ok.body.data.end_time).toBe('18:00');

      const removed = await request(app).delete(`/api/v1/working-hours/${otherDay.body.data.id}`).set(bearer(token));
      expect(removed.status).toBe(200);
      expect((await request(app).get(`${base}/working-hours`).set(bearer(token))).body.data).toHaveLength(2);
    });
  });

  describe('holidays', () => {
    it('adds, lists and removes holidays; one per date', async () => {
      const created = await request(app).post(`${base}/holidays`).set(bearer(token)).send({ name: 'National Day', date: '2026-09-23', is_recurring: true });
      expect(created.status).toBe(201);
      expect(created.body.message).toBe(msg('messages.holiday_created'));
      expect(created.body.data.is_recurring).toBe(true);

      const duplicate = await request(app).post(`${base}/holidays`).set(bearer(token)).send({ name: 'Again', date: '2026-09-23' });
      expect(duplicate.status).toBe(409);
      expect(duplicate.body.message).toBe(msg('errors.holiday_exists'));

      const invalid = await request(app).post(`${base}/holidays`).set(bearer(token)).send({ name: '', date: 'tomorrow' });
      expect(invalid.status).toBe(400);
      expect(fields(invalid).sort()).toEqual(['date', 'name']);

      await request(app).post(`${base}/holidays`).set(bearer(token)).send({ name: 'Eid', date: '2027-03-20' });
      const list = await request(app).get(`${base}/holidays`).set(bearer(token));
      expect(list.body.data.map((h: { name: string }) => h.name)).toEqual(['National Day', 'Eid']);
      const upcoming = await request(app).get(`${base}/holidays?from=2027-01-01`).set(bearer(token));
      expect(upcoming.body.data.map((h: { name: string }) => h.name)).toEqual(['Eid']);

      const removed = await request(app).delete(`/api/v1/holidays/${created.body.data.id}`).set(bearer(token));
      expect(removed.status).toBe(200);
      expect(removed.body.message).toBe(msg('messages.holiday_deleted'));
      expect((await request(app).delete(`/api/v1/holidays/${created.body.data.id}`).set(bearer(token))).status).toBe(404);
    });
  });

  /** 015 US5 — copy hours, edit a range across days, holiday ranges, copy holidays (S006-1…S006-4b). */
  describe('branch setup shortcuts (015 US5)', () => {
    const hoursOf = async (branchId: string) =>
      (await prisma.workingHours.findMany({ where: { branch_id: branchId }, orderBy: [{ day_of_week: 'asc' }, { start_time: 'asc' }] })).map((h) => `${h.day_of_week} ${h.start_time}-${h.end_time}`);
    const newBranch = async (code: string) => (await request(app).post('/api/v1/branches').set(bearer(token)).send({ name: code, code })).body.data.id as string;
    const addHours = (branchId: string, day: number, start: string, end: string) =>
      prisma.workingHours.create({ data: { branch_id: branchId, day_of_week: day, start_time: start, end_time: end } });
    const auditCount = async (where: Record<string, unknown>, expected: number) => {
      const started = Date.now();
      for (;;) {
        const count = await prisma.auditLog.count({ where });
        if (count >= expected || Date.now() - started > 4000) return count;
        await new Promise((r) => setTimeout(r, 50));
      }
    };

    beforeAll(startAudit);

    it('copies a day to other days, replacing what was there, and audits every row', async () => {
      const b = await newBranch('COPY1');
      await addHours(b, 0, '09:00', '13:00');
      await addHours(b, 0, '16:00', '20:00');
      await addHours(b, 1, '08:00', '12:00');
      const res = await request(app).post(`/api/v1/branches/${b}/working-hours/copy`).set(bearer(token)).send({ from_day: 0, to_days: [1, 2, 3, 4] });
      expect(res.status).toBe(200);
      expect(res.body.message).toBe(msg('messages.working_hours_copied'));
      expect(res.body.data).toHaveLength(10);
      expect(await hoursOf(b)).toEqual([0, 1, 2, 3, 4].flatMap((d) => [`${d} 09:00-13:00`, `${d} 16:00-20:00`]));
      expect(await auditCount({ entity_type: 'working_hours', description: 'copy:0', action: 'create' }, 8)).toBe(8);
      expect(await auditCount({ entity_type: 'working_hours', description: 'copy:0', action: 'delete' }, 1)).toBe(1);
    });

    it('refuses an empty source day and a target list containing the source', async () => {
      const b = await newBranch('COPY2');
      await addHours(b, 0, '09:00', '13:00');
      const empty = await request(app).post(`/api/v1/branches/${b}/working-hours/copy`).set(bearer(token)).send({ from_day: 3, to_days: [4] });
      expect(empty.status).toBe(422);
      expect(empty.body.message).toBe(msg('errors.hours_copy_empty_source'));
      const same = await request(app).post(`/api/v1/branches/${b}/working-hours/copy`).set(bearer(token)).send({ from_day: 0, to_days: [0, 1] });
      expect(same.status).toBe(400);
      expect(fields(same)).toContain('to_days');
      expect((await request(app).post(`/api/v1/branches/${b}/working-hours/copy`).set(bearer(token)).send({ from_day: 0, to_days: [] })).status).toBe(400);
      expect(await hoursOf(b)).toEqual(['0 09:00-13:00']);
    });

    it('edits a range on every day that has the same range when asked, all or nothing', async () => {
      const b = await newBranch('APPLY1');
      const ids: string[] = [];
      for (const d of [0, 1, 2, 3, 4]) ids.push((await addHours(b, d, '16:00', '21:00')).id);
      await addHours(b, 5, '16:00', '19:00'); // different range — untouched
      const res = await request(app).put(`/api/v1/working-hours/${ids[0]}`).set(bearer(token)).send({ end_time: '22:00', apply_to_matching: true });
      expect(res.status).toBe(200);
      expect(res.body.data.end_time).toBe('22:00');
      expect(await hoursOf(b)).toEqual([...[0, 1, 2, 3, 4].map((d) => `${d} 16:00-22:00`), '5 16:00-19:00']);
      expect(await auditCount({ entity_type: 'working_hours', action: 'update', entity_id: { in: ids.slice(1) } }, 4)).toBe(4);

      // without the flag only the one range changes
      const single = await request(app).put(`/api/v1/working-hours/${ids[1]}`).set(bearer(token)).send({ end_time: '23:00' });
      expect(single.status).toBe(200);
      expect(await hoursOf(b)).toContain('1 16:00-23:00');
      expect(await hoursOf(b)).toContain('2 16:00-22:00');

      // an apply that would overlap on one day changes nothing
      const c = await newBranch('APPLY2');
      const a0 = await addHours(c, 0, '16:00', '18:00');
      await addHours(c, 1, '16:00', '18:00');
      await addHours(c, 1, '18:30', '20:00');
      const clash = await request(app).put(`/api/v1/working-hours/${a0.id}`).set(bearer(token)).send({ end_time: '19:00', apply_to_matching: true });
      expect(clash.status).toBe(422);
      expect(clash.body.message).toBe(msg('errors.hours_overlap'));
      expect(clash.body.error).toMatchObject({ day_of_week: 1 });
      expect(await hoursOf(c)).toEqual(['0 16:00-18:00', '1 16:00-18:00', '1 18:30-20:00']);
    });

    it('creates a holiday range, refuses clashes and over-long ranges', async () => {
      const b = await newBranch('HOL1');
      const range = await request(app).post(`/api/v1/branches/${b}/holidays/range`).set(bearer(token)).send({ name: 'Eid', date: '2031-06-10', end_date: '2031-06-13' });
      expect(range.status).toBe(201);
      expect(range.body.message).toBe(msgWith('messages.holidays_created', { count: 4 }));
      expect(range.body.data).toHaveLength(4);
      expect(await prisma.holiday.count({ where: { branch_id: b } })).toBe(4);
      expect(await auditCount({ entity_type: 'holiday', description: 'range' }, 4)).toBe(4);

      const clash = await request(app).post(`/api/v1/branches/${b}/holidays/range`).set(bearer(token)).send({ name: 'More', date: '2031-06-12', end_date: '2031-06-15' });
      expect(clash.status).toBe(409);
      expect(clash.body.message).toBe(msg('errors.holiday_range_clash'));
      expect(clash.body.error.dates).toEqual(['2031-06-12', '2031-06-13']);
      expect(await prisma.holiday.count({ where: { branch_id: b } })).toBe(4);

      const long = await request(app).post(`/api/v1/branches/${b}/holidays/range`).set(bearer(token)).send({ name: 'Long', date: '2032-01-01', end_date: '2032-02-02' });
      expect(long.status).toBe(422);
      expect(long.body.message).toBe(msg('errors.holiday_range_invalid'));
      const backwards = await request(app).post(`/api/v1/branches/${b}/holidays/range`).set(bearer(token)).send({ name: 'Back', date: '2032-01-05', end_date: '2032-01-01' });
      expect(backwards.status).toBe(422);
      const thirty = await request(app).post(`/api/v1/branches/${b}/holidays/range`).set(bearer(token)).send({ name: 'Max', date: '2033-01-01', end_date: '2033-01-31' });
      expect(thirty.status).toBe(201);
    });

    it('copies upcoming and recurring holidays from another branch, skipping dates already there', async () => {
      const source = await newBranch('HOLSRC');
      const target = await newBranch('HOLDST');
      await prisma.holiday.createMany({
        data: [
          { branch_id: source, name: 'Past', date: new Date('2020-01-10T00:00:00Z') },
          { branch_id: source, name: 'Recurring', date: new Date('2019-05-01T00:00:00Z'), is_recurring: true },
          { branch_id: source, name: 'Future', date: new Date('2040-03-01T00:00:00Z') },
          { branch_id: source, name: 'Clash', date: new Date('2040-04-01T00:00:00Z') },
        ],
      });
      await prisma.holiday.create({ data: { branch_id: target, name: 'Mine', date: new Date('2040-04-01T00:00:00Z') } });
      const res = await request(app).post(`/api/v1/branches/${target}/holidays/copy`).set(bearer(token)).send({ source_branch_id: source });
      expect(res.status).toBe(201);
      expect(res.body.data.created.map((h: { name: string }) => h.name).sort()).toEqual(['Future', 'Recurring']);
      expect(res.body.data.skipped).toEqual(['2040-04-01']);
      expect(await prisma.holiday.count({ where: { branch_id: target } })).toBe(3);
      expect(await auditCount({ entity_type: 'holiday', description: `copy:${source}` }, 2)).toBe(2);

      expect((await request(app).post(`/api/v1/branches/${target}/holidays/copy`).set(bearer(token)).send({ source_branch_id: target })).status).toBe(422);
      const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Elsewhere' } });
      const foreign = await prisma.branch.create({ data: { organization_id: other.id, name: 'F', code: 'F' } });
      expect((await request(app).post(`/api/v1/branches/${target}/holidays/copy`).set(bearer(token)).send({ source_branch_id: foreign.id })).status).toBe(404);
      expect((await request(app).post(`/api/v1/branches/${foreign.id}/holidays/copy`).set(bearer(token)).send({ source_branch_id: source })).status).toBe(404);
    });

    it('updates availability at once when hours or holidays change (caches cleared)', async () => {
      const wednesday = nextDate(3, 3);
      const provider = await seedProvider(app, ctx);
      const hours = await request(app).post(`${base}/working-hours`).set(bearer(token)).send({ day_of_week: 3, start_time: '09:00', end_time: '17:00' });
      expect(hours.status).toBe(201);
      const slots = () => request(app).get(`/api/v1/appointments/slots?provider_id=${provider.id}&date=${wednesday}`).set(bearer(token));
      expect((await slots()).body.data.slots.length).toBe(6);
      await slots(); // cached

      const shrink = await request(app).put(`/api/v1/working-hours/${hours.body.data.id}`).set(bearer(token)).send({ end_time: '10:00' });
      expect(shrink.status).toBe(200);
      expect((await slots()).body.data.slots.length).toBe(2);

      const holiday = await request(app).post(`${base}/holidays/range`).set(bearer(token)).send({ name: 'Closed', date: wednesday, end_date: wednesday });
      expect(holiday.status).toBe(201);
      expect((await slots()).body.data.slots.length).toBe(0);
      expect((await request(app).delete(`/api/v1/holidays/${holiday.body.data[0].id}`).set(bearer(token))).status).toBe(200);
      expect((await slots()).body.data.slots.length).toBe(2);
      await waitForAudit({ entity_type: 'holiday', action: 'delete' });
    });
  });

  describe('permissions (spec §20 Branch read/write)', () => {
    it('lets every role read and only owner/admin write', async () => {
      const receptionist = await createUserWithRoles(app, ctx, ['receptionist']);
      const admin = await createUserWithRoles(app, ctx, ['admin']);
      expect((await request(app).get(`${base}/rooms`).set(bearer(receptionist.token))).status).toBe(200);
      expect((await request(app).get(`${base}/working-hours`).set(bearer(receptionist.token))).status).toBe(200);
      expect((await request(app).get(`${base}/holidays`).set(bearer(receptionist.token))).status).toBe(200);
      expect((await request(app).post(`${base}/rooms`).set(bearer(receptionist.token)).send({ name: 'X' })).status).toBe(403);
      expect((await request(app).post(`${base}/holidays`).set(bearer(receptionist.token)).send({ name: 'X', date: '2030-01-01' })).status).toBe(403);
      expect((await request(app).post(`${base}/rooms`).set(bearer(admin.token)).send({ name: 'Admin room' })).status).toBe(201);
    });
  });

  describe('branch rules (spec §5 rules 2–3)', () => {
    it('keeps exactly one main branch', async () => {
      const north = await request(app).post('/api/v1/branches').set(bearer(token)).send({ name: 'North', code: 'NORTH' });
      expect(north.status).toBe(201);
      expect(north.body.data.is_main).toBe(false);

      const demoteOnly = await request(app).put(`/api/v1/branches/${ctx.branchId}`).set(bearer(token)).send({ is_main: false });
      expect(demoteOnly.status).toBe(409);
      expect(demoteOnly.body.message).toBe(msg('errors.main_branch_required'));

      const promote = await request(app).put(`/api/v1/branches/${north.body.data.id}`).set(bearer(token)).send({ is_main: true });
      expect(promote.status).toBe(200);
      expect(promote.body.data.is_main).toBe(true);
      const previous = await request(app).get(`/api/v1/branches/${ctx.branchId}`).set(bearer(token));
      expect(previous.body.data.is_main).toBe(false);

      // restore for the other tests
      await request(app).put(`/api/v1/branches/${ctx.branchId}`).set(bearer(token)).send({ is_main: true });
    });

    it('refuses to deactivate a branch with active patients and enforces unique codes in the DB', async () => {
      const busy = await request(app).post('/api/v1/branches').set(bearer(token)).send({ name: 'Busy', code: 'BUSY' });
      await prisma.patient.create({ data: { branch_id: busy.body.data.id, patient_number: 'P-BUSY', first_name: 'A', last_name: 'B', phone: '+966500000777' } });
      const blocked = await request(app).delete(`/api/v1/branches/${busy.body.data.id}`).set(bearer(token));
      expect(blocked.status).toBe(409);
      expect(blocked.body.message).toBe(msg('errors.branch_in_use'));

      const empty = await request(app).post('/api/v1/branches').set(bearer(token)).send({ name: 'Empty', code: 'EMPTY' });
      expect((await request(app).delete(`/api/v1/branches/${empty.body.data.id}`).set(bearer(token))).status).toBe(200);

      await expect(prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'Dup', code: 'BUSY' } })).rejects.toThrow(/Unique constraint/);
      const viaApi = await request(app).post('/api/v1/branches').set(bearer(token)).send({ name: 'Dup', code: 'BUSY' });
      expect(viaApi.status).toBe(409);
    });
  });
});
