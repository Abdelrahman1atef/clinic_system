import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider, nextDate } from '../setup/scheduling';
import { msg } from '../setup/i18n';

/**
 * Audit 2026-10-19 (A2-1, spec §8 rule 1 "outside the provider's schedule"): a weekday without schedule rows counted as
 * "no schedule" and fell back to the branch hours, so a doctor working Sunday–Thursday was bookable on Saturday — their
 * day off — through slots, booking, next available and the calendar. Only a provider with no schedule at all at the branch
 * falls back to the branch hours now.
 */
describe('provider days off (audit A2-1)', () => {
  let ctx: SeededContext;
  let token: string;
  let patientId: string;
  let scheduled: { id: string };
  let unscheduled: { id: string };
  const saturday = nextDate(6); // the branch is open 10:00–14:00; the seeded schedule is Sunday–Thursday only
  // The Friday just before that Saturday (the branch is closed on Fridays), so the walk reaches the day off first.
  const friday = new Date(Date.parse(`${saturday}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    patientId = (await seedBranchCalendar(ctx)).patient.id;
    scheduled = await seedProvider(app, ctx);
    unscheduled = await seedProvider(app, ctx, { schedule: false });
  });
  afterAll(disconnectDb);

  it('offers no slot on a scheduled provider’s day off', async () => {
    const res = await request(app).get(`/api/v1/appointments/slots?provider_id=${scheduled.id}&date=${saturday}`).set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.data.slots).toEqual([]);
  });

  it('refuses a booking on that day as outside the schedule', async () => {
    const res = await request(app)
      .post('/api/v1/appointments')
      .set(bearer(token))
      .send({ patient_id: patientId, provider_id: scheduled.id, date: saturday, start_time: '10:00' });
    expect(res.status).toBe(400);
    expect((res.body.error as { message: string }[]).map((e) => e.message)).toContain(msg('errors.booking_outside_schedule'));
  });

  it('skips the day off when looking for the next available slot', async () => {
    const res = await request(app).get(`/api/v1/appointments/next-available?provider_id=${scheduled.id}&from=${friday}`).set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.data.date).not.toBe(saturday);
  });

  it('still books a provider with no schedule at all during the branch hours', async () => {
    const res = await request(app).get(`/api/v1/appointments/slots?provider_id=${unscheduled.id}&date=${saturday}`).set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.data.slots.length).toBeGreaterThan(0);
  });
});
