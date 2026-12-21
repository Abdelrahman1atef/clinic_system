/**
 * 079 #310: the restore path must not connect to a store the profile says does not exist.
 *
 * `restore.sh` runs `recovery-arm` after the data load, and `arm()` purged the Redis sessions unconditionally. On a clinic profile there is no
 * Redis - #269/#271/#272 moved the queue, the sessions, the rate-limit windows and the locks into PostgreSQL, and the profile runs
 * `SESSION_STORE=postgres` - so the purge opened a socket to a server that is not there, retried, gave up, and paid about forty seconds of
 * dead time on every rehearsal. It was caught, which is why nobody saw it: the epoch `arm()` writes is the real fence.
 *
 * These cases pin both halves: the Redis walk is skipped entirely on the database profile, and it still happens on the profile that uses Redis
 * (the positive control, so the first case is not asserting "the purge never runs").
 */
export {};

const scan = jest.fn();
const del = jest.fn();
const executeRaw = jest.fn();

jest.mock('../../src/config/env', () => ({ env: { SESSION_STORE: 'postgres' } }));
jest.mock('../../src/config/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
jest.mock('../../src/config/redis', () => ({ __esModule: true,
    // #370: the real module's other exports, so a caller that starts importing one is not undefined here.
    redisConfigured: () => true,
    RedisNotInProfileError: class extends Error {},
    default: { scan: (...a: unknown[]) => scan(...a), del: (...a: unknown[]) => del(...a) } }));
jest.mock('../../src/config/db', () => ({
  __esModule: true,
  default: {
    $executeRaw: (...a: unknown[]) => executeRaw(...a),
    $queryRaw: jest.fn().mockResolvedValue([]),
  },
}));

import { arm, purgeSessions } from '../../src/shared/installation-state/installation-state.repository';

const configEnv = () => (require('../../src/config/env') as { env: { SESSION_STORE: string } }).env;

beforeEach(() => {
  scan.mockReset();
  del.mockReset();
  executeRaw.mockReset().mockResolvedValue(1);
  configEnv().SESSION_STORE = 'postgres';
});

describe('purging sessions on the profile that keeps them in the database (#310)', () => {
  it('does not touch Redis at all, and says why the epoch is enough', async () => {
    await expect(purgeSessions()).resolves.toBe(0);
    expect(scan).not.toHaveBeenCalled();
    expect(del).not.toHaveBeenCalled();
  });

  it('arms the installation without opening a Redis connection, and still writes the epoch', async () => {
    const state = await arm({ operator: 'dr-owner', reason: 'restore rehearsal' });

    expect(state.mode).toBe('recovered');
    expect(executeRaw).toHaveBeenCalled();
    expect(scan).not.toHaveBeenCalled();
  });
});

describe('purging sessions on the profile that keeps them in Redis', () => {
  it('walks every key pattern and counts what it deleted', async () => {
    configEnv().SESSION_STORE = 'redis';
    scan.mockImplementation(async (cursor: string, _match: string, pattern: string) =>
      cursor === '0' && pattern === 'refresh:*' ? ['0', ['refresh:a', 'refresh:b']] : ['0', []]);
    del.mockResolvedValue(2);

    await expect(purgeSessions()).resolves.toBe(2);

    expect(scan.mock.calls.map((call) => call[2])).toEqual(['refresh:*', 'auth:idle:*']);
    expect(del).toHaveBeenCalledWith('refresh:a', 'refresh:b');
  });
});
