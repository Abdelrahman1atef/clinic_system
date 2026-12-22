import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';
import { fixClock, realClock } from './fixtures';

interface Row {
  period: string;
  from: string;
  to: string;
}

/**
 * Owner decision 2026-12-22 (owner, app chat): the clinic's working week starts on Saturday, not Sunday. A weekly
 * report's rows are the clinic's weeks — `Organization.week_starts_on` (Saturday by default) — and a clinic that changes
 * the day gets its own weeks at once, not the weeks an earlier request cached.
 */
describe('reports: the clinic\'s first day of the week', () => {
  let ctx: CycleContext;
  const OCTOBER = 'from=2026-10-01&to=2026-10-20&group_by=week';

  /** The periods of the revenue report's weekly rows, in order (an empty clinic still has its buckets). */
  const periods = async (): Promise<string[]> => {
    const res = await request(app).get(`/api/v1/reports/revenue?${OCTOBER}`).set(bearer(ctx.ownerToken));
    expect(res.status).toBe(200);
    return (res.body.data.rows as Row[]).map((row) => row.period);
  };

  const setWeekStart = (day: number) => prisma.organization.update({ where: { id: ctx.organizationId }, data: { week_starts_on: day } });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    fixClock('2026-10-20', '10:00');
  });
  afterAll(async () => {
    realClock();
    await disconnectDb();
  });

  it('groups a weekly report from Saturday — the clinic\'s default first day of the week', async () => {
    // 8 October 2026 is a Thursday: its week runs 3–9 October, not 4–10.
    expect(await periods()).toEqual(['2026-09-26', '2026-10-03', '2026-10-10', '2026-10-17']);
  });

  it('does not serve the weeks cached before the clinic changed its first day of the week', async () => {
    // The request above cached the Saturday weeks. A cached answer keyed without the week start would be served here.
    await setWeekStart(0);
    expect(await periods()).toEqual(['2026-09-27', '2026-10-04', '2026-10-11', '2026-10-18']);
    // …and the Sunday answer is not served back to the Saturday clinic either.
    await setWeekStart(6);
    expect(await periods()).toEqual(['2026-09-26', '2026-10-03', '2026-10-10', '2026-10-17']);
  });
});
