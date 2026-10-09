import redis from '../../src/config/redis';
import { dashboardPrefix, invalidateDashboard, remember } from '../../src/shared/cache';

const ORG = 'test-org';
const KEY = 'org:test-org:rpt:revenue:all:from=2026-10-01&to=2026-10-08';
const DASH_A = 'org:test-org:rpt:dash:branch-a:2026-10-08:all';
const DASH_A_OWN = 'org:test-org:rpt:dash:branch-a:2026-10-08:own:user-1';
const DASH_A10 = 'org:test-org:rpt:dash:branch-a10:2026-10-08:all';
const DASH_B = 'org:test-org:rpt:dash:branch-b:2026-10-08:fin';

/** 025 T006 (research R7; MVP v1.20 §15 rule 14, FR-032 – FR-034): the report caches. */
describe('report caching (shared/cache.ts)', () => {
  beforeEach(async () => {
    await redis.del(KEY, DASH_A, DASH_A_OWN, DASH_A10, DASH_B);
  });

  afterAll(async () => {
    await redis.del(KEY, DASH_A, DASH_A_OWN, DASH_A10, DASH_B);
  });

  it('serves the second read from Redis without running the loader', async () => {
    const loader = jest.fn().mockResolvedValueOnce({ n: 1 }).mockResolvedValueOnce({ n: 2 });
    expect(await remember(KEY, 60, loader)).toEqual({ n: 1 });
    expect(await remember(KEY, 60, loader)).toEqual({ n: 1 });
    expect(loader).toHaveBeenCalledTimes(1);
    expect(await redis.ttl(KEY)).toBeGreaterThan(0);
  });

  it('recomputes with fresh and replaces the cached answer', async () => {
    const loader = jest.fn().mockResolvedValueOnce({ n: 1 }).mockResolvedValueOnce({ n: 2 });
    await remember(KEY, 60, loader);
    expect(await remember(KEY, 60, loader, { fresh: true })).toEqual({ n: 2 });
    expect(loader).toHaveBeenCalledTimes(2);
    // The next ordinary read gets the recomputed answer.
    expect(await remember(KEY, 60, jest.fn())).toEqual({ n: 2 });
  });

  it('keeps the old three-argument calls working (fresh is optional)', async () => {
    expect(await remember(KEY, 60, async () => 'v', {})).toBe('v');
    expect(await remember(KEY, 60, async () => 'other')).toBe('v');
  });

  it('names the dashboard keys of a branch by prefix, starting with the organisation', () => {
    expect(dashboardPrefix(ORG, 'branch-a')).toBe('org:test-org:rpt:dash:branch-a:');
  });

  it('clears the dashboard of one branch only', async () => {
    await Promise.all([DASH_A, DASH_A_OWN, DASH_A10, DASH_B, KEY].map((key) => redis.set(key, '1')));
    await invalidateDashboard(ORG, 'branch-a');
    expect(await redis.exists(DASH_A)).toBe(0);
    expect(await redis.exists(DASH_A_OWN)).toBe(0);
    expect(await redis.exists(DASH_A10)).toBe(1);
    expect(await redis.exists(DASH_B)).toBe(1);
    expect(await redis.exists(KEY)).toBe(1);
  });

  describe('when Redis fails (FR-034)', () => {
    afterEach(() => jest.restoreAllMocks());

    it('computes the answer from the loader when reads and writes fail', async () => {
      jest.spyOn(redis, 'get').mockRejectedValue(new Error('Connection is closed.'));
      jest.spyOn(redis, 'set').mockRejectedValue(new Error('Connection is closed.'));
      const loader = jest.fn().mockResolvedValue({ n: 3 });
      expect(await remember(KEY, 60, loader)).toEqual({ n: 3 });
      expect(await remember(KEY, 60, loader, { fresh: true })).toEqual({ n: 3 });
      expect(loader).toHaveBeenCalledTimes(2);
    });

    it('never throws when clearing the dashboard', async () => {
      jest.spyOn(redis, 'scan').mockRejectedValue(new Error('Connection is closed.'));
      await expect(invalidateDashboard(ORG, 'branch-a')).resolves.toBeUndefined();
    });

    it('still fails when the loader itself fails (a real error is not hidden)', async () => {
      jest.spyOn(redis, 'get').mockRejectedValue(new Error('Connection is closed.'));
      await expect(remember(KEY, 60, async () => { throw new Error('db down'); })).rejects.toThrow('db down');
    });
  });
});
