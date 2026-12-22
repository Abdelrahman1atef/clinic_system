jest.mock('../../src/config/redis', () => ({ __esModule: true,
    // #370: the real module's other exports, so a caller that starts importing one is not undefined here.
    redisConfigured: () => true,
    RedisNotInProfileError: class extends Error {},
    default: { set: jest.fn(), get: jest.fn(), del: jest.fn() } }));

import redis from '../../src/config/redis';
import { storeChallengeIfAbsent } from '../../src/shared/challenge';

/**
 * #98: `storeChallengeIfAbsent` is the one step that makes the pending enrolment secret a claim rather than a read followed by
 * a write. What has to hold is not "it stores" but "it stores only when nothing is there": `SET` with `NX`, and a false answer
 * when the key existed. A plain `SET` would pass a test that only checked the value.
 */
const set = redis.set as unknown as jest.Mock;

describe('storeChallengeIfAbsent (#98)', () => {
  beforeEach(() => set.mockReset());

  it('stores with SET NX and the TTL, so an existing secret cannot be replaced', async () => {
    set.mockResolvedValue('OK');
    await expect(storeChallengeIfAbsent('clinic-factor', 'user-1', { pending_secret: 'SECRET' }, 600)).resolves.toBe(true);
    expect(set).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledWith(expect.stringContaining('clinic-factor:challenge:'), JSON.stringify({ pending_secret: 'SECRET' }), 'EX', 600, 'NX');
  });

  it('answers false when the slot was already taken', async () => {
    set.mockResolvedValue(null);
    await expect(storeChallengeIfAbsent('clinic-factor', 'user-1', { pending_secret: 'SECRET' }, 600)).resolves.toBe(false);
  });

  it('keeps the raw identifier out of the key', async () => {
    set.mockResolvedValue('OK');
    await storeChallengeIfAbsent('clinic-factor', 'user-1', { pending_secret: 'SECRET' }, 600);
    expect(set.mock.calls[0][0]).not.toContain('user-1');
  });
});
