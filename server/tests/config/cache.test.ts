import redis from '../../src/config/redis';
import { availabilityPrefixes, invalidateAvailability } from '../../src/shared/cache';

const ORG = 'cache-test-org';
const BRANCH = 'cache-test-branch';

describe('availability cache helper (015 R3, 026 R17)', () => {
  afterAll(async () => {
    await redis.del(`org:${ORG}:appt:${BRANCH}:today:2026-01-01`, `org:${ORG}:slots:${BRANCH}:p:2026-01-01:30`, `org:${ORG}:patients:${BRANCH}:x`);
  });

  it('builds the appointment and slot prefixes starting with the organisation', () => {
    expect(availabilityPrefixes(ORG, BRANCH)).toEqual([`org:${ORG}:appt:${BRANCH}:`, `org:${ORG}:slots:${BRANCH}:`]);
  });

  it('clears both prefixes and leaves other keys alone', async () => {
    await redis.set(`org:${ORG}:appt:${BRANCH}:today:2026-01-01`, '1');
    await redis.set(`org:${ORG}:slots:${BRANCH}:p:2026-01-01:30`, '1');
    await redis.set(`org:${ORG}:patients:${BRANCH}:x`, '1');
    await invalidateAvailability(ORG, BRANCH);
    expect(await redis.exists(`org:${ORG}:appt:${BRANCH}:today:2026-01-01`)).toBe(0);
    expect(await redis.exists(`org:${ORG}:slots:${BRANCH}:p:2026-01-01:30`)).toBe(0);
    expect(await redis.exists(`org:${ORG}:patients:${BRANCH}:x`)).toBe(1);
  });

  it('swallows a Redis failure', async () => {
    const spy = jest.spyOn(redis, 'scan').mockRejectedValue(new Error('redis down'));
    await expect(invalidateAvailability(ORG, BRANCH)).resolves.toBeUndefined();
    spy.mockRestore();
  });
});
