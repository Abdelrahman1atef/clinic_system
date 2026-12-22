import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { bearer, seedOrgBranchAdmin, loginAs } from '../setup/auth';
import { buckets } from '../../src/shared/report-periods';

/**
 * Audit 2026-10-19 (A10-01): `from=9999-12-31&to=9999-12-31` passed the date checks, and walking its buckets never
 * ended — `toISOString()` turns the year 10000 into `+010000-…`, which sorts before `9999-…` — so one Reports reader
 * froze the API for every clinic. Report dates now stay within 2000–2100 and the walk cannot spin.
 */
describe('report period bounds (audit A10-01)', () => {
  let token: string;

  beforeAll(async () => {
    await resetDb();
    await seedOrgBranchAdmin();
    token = await loginAs(app);
  });
  afterAll(disconnectDb);

  it.each(['revenue', 'appointments', 'patients'])('refuses a period past the year 2100 on /reports/%s (422, fast)', async (report) => {
    const res = await request(app).get(`/api/v1/reports/${report}?from=9999-12-31&to=9999-12-31&group_by=day`).set(bearer(token));
    expect(res.status).toBe(422);
    expect((res.body.error as { field: string }[]).map((e) => e.field)).toEqual(expect.arrayContaining(['from', 'to']));
  }, 10000);

  it('refuses a dashboard date before the year 2000', async () => {
    const res = await request(app).get('/api/v1/reports/dashboard?date=1899-01-01').set(bearer(token));
    expect(res.status).toBe(422);
  });

  it('never lets the bucket walk spin', () => {
    expect(buckets('2026-01-01', '2026-01-03', 'day', 6)).toHaveLength(3);
    expect(() => buckets('9999-12-31', '9999-12-31', 'day', 6)).toThrow('did not advance');
  });
});
