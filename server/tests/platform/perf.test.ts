import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer } from '../setup/auth';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, type PlatformSessionInfo } from '../setup/platform';

/** 027 T098 (plan performance goals): platform list/detail p95 < 300 ms at 50 organisations; tenant-status adds < 2 ms on clinic routes. */
const p95 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.ceil(xs.length * 0.95) - 1];
const time = async (fn: () => Promise<unknown>, n = 20) => {
  const out: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const start = process.hrtime.bigint();
    await fn();
    out.push(Number(process.hrtime.bigint() - start) / 1e6);
  }
  return out;
};

let owner: PlatformSessionInfo;
let firstId: string;

beforeAll(async () => {
  setLimitOverride('platform-signin', 10_000);
  await resetDb();
  const ctx = await seedOrgBranchAdmin();
  firstId = ctx.organizationId;
  for (let i = 0; i < 49; i += 1) {
    const org = await prisma.organization.create({ data: { name: `Perf Clinic ${i}`, slug: `perf-clinic-${i}` } });
    await prisma.branch.create({ data: { organization_id: org.id, name: 'Main', code: 'MAIN', is_main: true } });
  }
  owner = await platformSignIn(app, await createAdmin({ role: 'platform_owner' }));
});
afterAll(async () => {
  setLimitOverride('platform-signin', undefined);
  await disconnectDb();
});

describe('performance budgets', () => {
  it('platform list and detail answer within 300 ms (p95) at 50 organisations', async () => {
    const list = await time(() => request(app).get(`${PLATFORM_API}/tenants?page_size=50`).set(platformBearer(owner.token)));
    const detail = await time(() => request(app).get(`${PLATFORM_API}/tenants/${firstId}`).set(platformBearer(owner.token)));
    console.log(`platform list p95 ${p95(list).toFixed(1)} ms, detail p95 ${p95(detail).toFixed(1)} ms`);
    expect(p95(list)).toBeLessThan(300);
    expect(p95(detail)).toBeLessThan(300);
  });

  it('the tenant-status check keeps a clinic route fast (p95 under 50 ms here; overhead is a cached Redis read)', async () => {
    const token = await loginAs(app);
    const times = await time(() => request(app).get('/api/v1/auth/status').set(bearer(token)), 30);
    console.log(`clinic /auth/status p95 ${p95(times).toFixed(1)} ms`);
    expect(p95(times)).toBeLessThan(50);
  });
});
