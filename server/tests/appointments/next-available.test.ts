import request from 'supertest';
import { randomUUID } from 'crypto';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider, nextDate, pastDate } from '../setup/scheduling';
import { firstFreeSlot, type AvailabilityInput } from '../../src/modules/appointment/appointment.availability';
import { addDays, nowInZone } from '../../src/shared/time';

/** 015 R6 / spec §8 "Next available" (S007-1b, FR-001). */
describe('appointments: next available', () => {
  let ctx: SeededContext;
  let token: string;
  let provider: { id: string; token: string };
  let patientId: string;
  const sunday = nextDate(0, 3);
  const monday = addDays(sunday, 1);
  const tuesday = addDays(sunday, 2);
  const wednesday = addDays(sunday, 3);

  const next = (query: string) => request(app).get(`/api/v1/appointments/next-available?${query}`).set(bearer(token));
  const book = (body: Record<string, unknown>) =>
    request(app).post('/api/v1/appointments').set(bearer(token)).send({ patient_id: patientId, provider_id: provider.id, ...body });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    patientId = (await seedBranchCalendar(ctx)).patient.id;
    provider = await seedProvider(app, ctx);
  });
  afterAll(disconnectDb);

  it('returns the first free slot of the day asked for', async () => {
    const res = await next(`provider_id=${provider.id}&from=${sunday}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ date: sunday, start_time: '09:00', end_time: '09:30', duration: 30 });
  });

  it('takes the duration from the request or the service and skips gaps that are too small', async () => {
    expect((await book({ date: sunday, start_time: '09:00' })).status).toBe(201);
    expect((await next(`provider_id=${provider.id}&from=${sunday}`)).body.data).toMatchObject({ start_time: '09:30' });
    const long = await next(`provider_id=${provider.id}&from=${sunday}&duration=150`);
    expect(long.body.data).toEqual({ date: sunday, start_time: '09:30', end_time: '12:00', duration: 150 });
    const tooLong = await next(`provider_id=${provider.id}&from=${sunday}&duration=180`);
    expect(tooLong.body.data).toMatchObject({ date: monday, start_time: '09:00' });

    const service = await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Long', duration: 150, default_price: 10 } });
    const viaService = await next(`provider_id=${provider.id}&from=${sunday}&service_id=${service.id}`);
    expect(viaService.body.data).toMatchObject({ date: sunday, start_time: '09:30', duration: 150 });
  });

  it('skips a fully booked day, an exact holiday and a recurring holiday', async () => {
    expect((await book({ date: sunday, start_time: '09:30', duration: 150 })).status).toBe(201);
    await prisma.holiday.create({ data: { branch_id: ctx.branchId, name: 'Eid', date: new Date(`${monday}T00:00:00.000Z`) } });
    const lastYear = `${Number(tuesday.slice(0, 4)) - 1}${tuesday.slice(4)}`;
    await prisma.holiday.create({ data: { branch_id: ctx.branchId, name: 'Founding day', date: new Date(`${lastYear}T00:00:00.000Z`), is_recurring: true } });
    const res = await next(`provider_id=${provider.id}&from=${sunday}`);
    expect(res.body.data).toMatchObject({ date: wednesday, start_time: '09:00' });
  });

  it('never lands inside the branch break', async () => {
    const afternoon = await seedProvider(app, ctx, { schedule: false });
    await prisma.providerSchedule.create({ data: { user_id: afternoon.id, branch_id: ctx.branchId, day_of_week: 0, start_time: '12:00', end_time: '17:00', slot_duration: 30 } });
    const res = await next(`provider_id=${afternoon.id}&from=${sunday}&duration=90`);
    expect(res.body.data).toMatchObject({ date: sunday, start_time: '14:00', end_time: '15:30' });
  });

  it('treats a start date in the past as today', async () => {
    const today = nowInZone('Asia/Riyadh').date;
    const res = await next(`provider_id=${provider.id}&from=${pastDate()}`);
    expect(res.status).toBe(200);
    expect(res.body.data.date >= today).toBe(true);
  });

  it('answers null when nothing fits within 60 days', async () => {
    const res = await next(`provider_id=${provider.id}&from=${sunday}&duration=480`);
    expect(res.status).toBe(200);
    expect(res.body.data).toBeNull();
  });

  it('refuses an unknown provider and bad input', async () => {
    expect((await next(`provider_id=${randomUUID()}`)).status).toBe(404);
    expect((await next('')).status).toBe(400);
    expect((await next(`provider_id=${provider.id}&duration=1`)).status).toBe(400);
  });

  describe('firstFreeSlot (pure)', () => {
    const open: AvailabilityInput = {
      hours: [{ start_time: '09:00', end_time: '12:00', break_start: null, break_end: null }],
      schedule: [],
      holiday: false,
      bookings: [],
    };
    const step = () => 30;

    it('only counts start times from now on today, and ignores earlier dates', () => {
      const days = [
        { date: '2030-01-04', input: open },
        { date: '2030-01-05', input: open },
        { date: '2030-01-06', input: open },
      ];
      expect(firstFreeSlot(days, 30, step, { date: '2030-01-05', minutes: 10 * 60 })).toEqual({ date: '2030-01-05', start_time: '10:00', end_time: '10:30', duration: 30 });
      expect(firstFreeSlot(days, 30, step, { date: '2030-01-05', minutes: 12 * 60 })).toMatchObject({ date: '2030-01-06', start_time: '09:00' });
    });
  });
});
