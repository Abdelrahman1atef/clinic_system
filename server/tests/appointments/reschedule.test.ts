import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider, nextDate } from '../setup/scheduling';

/** 015 R8 / spec §8 rule 8 — atomic, self-tolerant reschedule (S007-6, FR-007). */
describe('appointments: reschedule', () => {
  let ctx: SeededContext;
  let token: string;
  let drA: { id: string; token: string };
  let drB: { id: string; token: string };
  let patientId: string;
  let roomId: string;
  const sunday = nextDate(0, 3);
  const monday = nextDate(1, 3);
  const friday = nextDate(5, 3);

  const book = (body: Record<string, unknown>, tk = token) =>
    request(app).post('/api/v1/appointments').set(bearer(tk)).send({ patient_id: patientId, provider_id: drA.id, ...body });
  const move = (id: string, body: Record<string, unknown>, tk = token) =>
    request(app).post(`/api/v1/appointments/${id}/reschedule`).set(bearer(tk)).send(body);
  const statusOf = async (id: string) => (await prisma.appointment.findUnique({ where: { id } }))!;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    const cal = await seedBranchCalendar(ctx);
    patientId = cal.patient.id;
    roomId = cal.room1.id;
    drA = await seedProvider(app, ctx);
    drB = await seedProvider(app, ctx);
  });
  afterAll(disconnectDb);

  it('moves a 60-minute 10:00 appointment to 10:30 (its own time no longer blocks it)', async () => {
    const old = (await book({ date: sunday, start_time: '10:00', duration: 60, type: 'follow_up', priority: 'urgent', source: 'phone', notes: 'keep me' })).body.data;
    const res = await move(old.id, { date: sunday, start_time: '10:30' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ start_time: '10:30', end_time: '11:30', duration: 60, status: 'scheduled', rescheduled_from: old.id, type: 'follow_up', priority: 'urgent', source: 'phone', notes: 'keep me' });
    const row = await statusOf(old.id);
    expect(row.status).toBe('cancelled');
    expect(row.cancellation_reason).toBe('rescheduled');
  });

  it('refuses a slot taken by another appointment and leaves the old one scheduled', async () => {
    await book({ date: monday, start_time: '09:00' });
    const old = (await book({ date: monday, start_time: '10:00' })).body.data;
    const res = await move(old.id, { date: monday, start_time: '09:00' });
    expect(res.status).toBe(409);
    expect((await statusOf(old.id)).status).toBe('scheduled');
    expect(await prisma.appointment.count({ where: { rescheduled_from: old.id } })).toBe(0);
  });

  it('refuses time outside hours with 400 and changes nothing', async () => {
    const old = (await book({ date: monday, start_time: '11:00' })).body.data;
    const res = await move(old.id, { date: friday, start_time: '10:00' });
    expect(res.status).toBe(400);
    expect((await statusOf(old.id)).status).toBe('scheduled');
  });

  it('refuses a completed appointment with 409', async () => {
    const old = (await book({ date: sunday, start_time: '09:00' })).body.data;
    await prisma.appointment.update({ where: { id: old.id }, data: { status: 'completed' } });
    expect((await move(old.id, { date: sunday, start_time: '09:30' })).status).toBe(409);
  });

  it('lets a doctor (scope own) move to a later own time but not to another provider', async () => {
    const mine = (await book({ date: sunday, start_time: '09:00', provider_id: drB.id }, token)).body.data;
    const denied = await move(mine.id, { date: sunday, start_time: '09:30', provider_id: drA.id }, drB.token);
    expect(denied.status).toBe(403);
    expect((await statusOf(mine.id)).status).toBe('scheduled');
    const ok = await move(mine.id, { date: sunday, start_time: '09:30' }, drB.token);
    expect(ok.status).toBe(201);
    expect(ok.body.data.provider_id).toBe(drB.id);
  });

  it('keeps the admin override working', async () => {
    const blocker = (await book({ date: sunday, start_time: '11:30', room_id: roomId })).body.data;
    const old = (await book({ date: monday, start_time: '11:30' })).body.data;
    const res = await move(old.id, { date: sunday, start_time: '11:30', override_conflicts: true });
    expect(res.status).toBe(201);
    expect(blocker.id).not.toBe(res.body.data.id);
  });
});
