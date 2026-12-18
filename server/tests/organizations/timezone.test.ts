import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb, prisma } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { markOverdueForJob } from '../../src/modules/billing/billing.service';

/**
 * Audit 2026-10-19 (A1-7): the clinic's own settings accepted any text as the time zone — `Mars/Base` then made every
 * zoned computation of that clinic throw, and the daily overdue sweep stopped at it, skipping every clinic after it.
 */
describe('organisation time zone (audit A1-7)', () => {
  let ctx: SeededContext;
  let token: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
  });
  afterAll(disconnectDb);

  const put = (body: object) => request(app).put(`/api/v1/organizations/${ctx.organizationId}`).set(bearer(token)).send(body);

  it('refuses a time zone the runtime does not know and keeps a real one', async () => {
    const bad = await put({ timezone: 'Mars/Base' });
    expect(bad.status).toBe(400);
    expect((bad.body.error as { field: string }[]).map((e) => e.field)).toContain('timezone');
    expect((await put({ timezone: 'Asia/Dubai' })).status).toBe(200);
  });

  it('keeps sweeping the other clinics when one has a broken time zone', async () => {
    // A row written before the check existed (straight into the table).
    await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Broken zone', email: 'zone@test.clinic', phone: '+966500000777', timezone: 'Mars/Base' } });
    await expect(markOverdueForJob()).resolves.toEqual(expect.any(Number));
  });
});
