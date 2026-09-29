import redis from '../../src/config/redis';
import { availabilityPrefixes, invalidateAvailability } from '../../src/shared/cache';
import { cacheKeys } from '../../src/modules/appointment/appointment.constants';

const BRANCH = 'cache-test-branch';

describe('availability cache helper (015 R3)', () => {
  afterAll(async () => {
    await redis.del(`appt:${BRANCH}:today:2026-01-01`, `slots:${BRANCH}:p:2026-01-01:30`, `patients:${BRANCH}:x`);
  });

  it('exposes the appointment and slot prefixes shared with cacheKeys', () => {
    expect(availabilityPrefixes(BRANCH)).toEqual([`appt:${BRANCH}:`, `slots:${BRANCH}:`]);
    expect(cacheKeys.branch(BRANCH)).toBe(`appt:${BRANCH}:`);
    expect(cacheKeys.slotsPrefix(BRANCH)).toBe(`slots:${BRANCH}:`);
  });

  it('clears both prefixes and leaves other keys alone', async () => {
    await redis.set(`appt:${BRANCH}:today:2026-01-01`, '1');
    await redis.set(`slots:${BRANCH}:p:2026-01-01:30`, '1');
    await redis.set(`patients:${BRANCH}:x`, '1');
    await invalidateAvailability(BRANCH);
    expect(await redis.exists(`appt:${BRANCH}:today:2026-01-01`)).toBe(0);
    expect(await redis.exists(`slots:${BRANCH}:p:2026-01-01:30`)).toBe(0);
    expect(await redis.exists(`patients:${BRANCH}:x`)).toBe(1);
  });

  it('swallows a Redis failure', async () => {
    const spy = jest.spyOn(redis, 'scan').mockRejectedValue(new Error('redis down'));
    await expect(invalidateAvailability(BRANCH)).resolves.toBeUndefined();
    spy.mockRestore();
  });
});
