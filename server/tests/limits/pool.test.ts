import { prisma, resetDb, disconnectDb } from '../setup/db';
import { useLimits } from './helpers';

/**
 * Audit TEN-04 follow-up (withLocks): the guard's lock transaction holds one connection of the bypass client's pool, and its reads (the organisation,
 * the overrides, the counts) used to take a SECOND one from the same pool. N clinics guarding at once, N = the pool size, each held a connection and
 * waited for another: every guard stalled until the pool timeout and failed ("Timed out fetching a new connection"). The reads now run on the lock
 * transaction's own client, so a guard needs one bypass connection however many clinics guard at once. The bypass pool is made 2 here and the
 * limit module is loaded afresh so it uses it; two clinics guarding at once must both succeed (and a clinic at its limit is still refused).
 */
describe('the limit guard under a small bypass connection pool (withLocks)', () => {
  const POOL = 2;
  const CLINICS = 4;
  const organizations: string[] = [];
  const originalBypassUrl = process.env.DATABASE_BYPASS_URL;
  let limits: typeof import('../../src/modules/limit/limit.service');
  let closeIsolated: () => Promise<void>;

  beforeAll(async () => {
    await resetDb();
    for (let i = 0; i < CLINICS; i += 1) {
      const organization = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: `Pool clinic ${i}`, slug: `pool-clinic-${i}` } });
      await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main', code: 'MAIN', is_main: true } });
      organizations.push(organization.id);
    }
    const url = originalBypassUrl as string;
    process.env.DATABASE_BYPASS_URL = `${url}${url.includes('?') ? '&' : '?'}connection_limit=${POOL}&pool_timeout=8`;
    jest.resetModules();
    limits = await import('../../src/modules/limit/limit.service');
    const bypass = (await import('../../src/config/db-bypass')).bypassDb;
    const redis = (await import('../../src/config/redis')).default;
    closeIsolated = async () => {
      await bypass.$disconnect();
      redis.disconnect();
    };
  });
  afterAll(async () => {
    process.env.DATABASE_BYPASS_URL = originalBypassUrl;
    await closeIsolated();
    await disconnectDb();
  });

  it('lets several clinics guard a creation at the same moment (each guard needs one bypass connection, not two)', async () => {
    for (const id of organizations) await useLimits(id, { users: 10 });
    const started = Date.now();
    const results = await Promise.allSettled(organizations.map((id) => limits.guard(id, [{ kind: 'users', add: 1 }], async () => `ran:${id}`)));
    expect(results.map((r) => (r.status === 'fulfilled' ? r.value : String((r.reason as Error).message).replace(/\s+/g, ' ').slice(0, 120)))).toEqual(
      organizations.map((id) => `ran:${id}`)
    );
    // Before the fix every guard waited out the 8 s pool timeout.
    expect(Date.now() - started).toBeLessThan(6000);
  }, 60_000);

  it('still refuses a clinic at its limit while the others pass (the reads are real, on the lock transaction)', async () => {
    await useLimits(organizations[0], { users: 0 });
    for (const id of organizations.slice(1)) await useLimits(id, { users: 10 });
    const results = await Promise.allSettled(organizations.map((id) => limits.guard(id, [{ kind: 'users', add: 1 }], async () => 'ran')));
    expect(results[0].status).toBe('rejected');
    expect((results[0] as PromiseRejectedResult).reason).toMatchObject({ details: { code: 'plan_limit_reached', limit: 'users', allowed: 0 } });
    expect(results.slice(1).map((r) => r.status)).toEqual(Array(CLINICS - 1).fill('fulfilled'));
  }, 60_000);

  it('lets several clinics check the monthly message allowance at the same moment', async () => {
    for (const id of organizations) await useLimits(id, { messages_per_month: 100 });
    const results = await Promise.allSettled(
      organizations.map((id) => limits.withMessageAllowance(id, { source: 'manual', channelSource: 'own' }, new Date(), async (verdict) => verdict.decision))
    );
    expect(results.map((r) => (r.status === 'fulfilled' ? r.value : String((r.reason as Error).message).slice(0, 120)))).toEqual(Array(CLINICS).fill('allow'));
  }, 60_000);
});
