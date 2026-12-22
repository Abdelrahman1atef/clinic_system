/**
 * 079 (#286) review: the hosted profile's path, which is the one production runs.
 *
 * The database path was the new work, and the Redis path next to it was left as `get` -> `run` -> `set NX` - so two concurrent callers both found nothing, both
 * ran the operation, and one `set` lost the race. The seam offered two behaviours under one name and the deployed one was the unfixed one. These cases hold the
 * Redis path to the same contract: claim before running, give the claim back when the operation throws, and refuse a duplicate rather than running it.
 */
jest.mock('../../src/config/redis', () => {
  // A store with the three commands the module uses, in the shape ioredis answers them: `set ... NX` returns `'OK'` or `null`.
  const data = new Map<string, string>();
  return {
    __esModule: true,
    // #370: the real module's other exports, so a caller that starts importing one is not undefined here.
    redisConfigured: () => true,
    RedisNotInProfileError: class extends Error {},
    default: {
      data,
      async set(key: string, value: string, _ex: string, _ttl: number, nx?: string) {
        if (nx === 'NX' && data.has(key)) return null;
        data.set(key, value);
        return 'OK';
      },
      async get(key: string) {
        return data.has(key) ? data.get(key)! : null;
      },
      async del(key: string) {
        return data.delete(key) ? 1 : 0;
      },
      // The two conditional operations, modelled the way the scripts behave: compare the stored value to the caller's token, then write or delete. A release
      // passes one argument after the key, a write passes three - which is enough for a fake whose job is the contract, not Lua.
      async eval(_script: string, _keys: number, key: string, ...args: string[]) {
        if (data.get(key) !== args[0]) return 0;
        if (args.length === 1) return data.delete(key) ? 1 : 0;
        data.set(key, args[1]);
        return 1;
      },
    },
  };
});

import redis from '../../src/config/redis';
import { IdempotencyInFlight, rememberOnceRedis } from '../../src/shared/idempotency';

const data = (redis as unknown as { data: Map<string, string> }).data;
const key = (name: string) => `test:idem:redis:${name}`;

describe('the idempotency record on the hosted profile (079 #286)', () => {
  beforeEach(() => data.clear());

  it('claims before it runs, so two concurrent callers run the operation once', async () => {
    let runs = 0;
    const work = async () => {
      runs += 1;
      await new Promise((resolve) => setTimeout(resolve, 50));
      return { chargeId: 'ch_race' };
    };
    const [a, b] = await Promise.all([rememberOnceRedis(key('race'), 60, work), rememberOnceRedis(key('race'), 60, work)]);
    expect(runs).toBe(1);
    expect(a).toEqual(b);
  });

  it('replays the recorded answer instead of running the operation again', async () => {
    let runs = 0;
    const work = async () => ({ n: ++runs });
    const first = await rememberOnceRedis(key('replay'), 60, work);
    const second = await rememberOnceRedis(key('replay'), 60, work);
    expect(runs).toBe(1);
    expect(second).toEqual(first);
  });

  it('gives the claim back when the operation throws, so a retry runs instead of being refused', async () => {
    // The database path's equivalent case, and the reason both were fixed together: a sentinel left behind with no answer is indistinguishable from a live claim.
    await expect(
      rememberOnceRedis(key('throws'), 60, async () => {
        throw new Error('provider timeout');
      }),
    ).rejects.toThrow('provider timeout');
    expect(data.has(key('throws'))).toBe(false);

    let runs = 0;
    const recovered = await rememberOnceRedis(key('throws'), 60, async () => ({ n: ++runs }));
    expect(runs).toBe(1);
    expect(recovered).toEqual({ n: 1 });
  });

  it('does not delete a claim that is no longer its own when the operation throws', async () => {
    // The guard the token buys, and the reason a shared sentinel was not enough: with one constant there is no way to tell your claim from somebody else's, so a
    // failed run would delete the claim of the caller that took over after your TTL ran out.
    const target = key('takeover-throws');
    await expect(
      rememberOnceRedis(target, 60, async () => {
        data.set(target, 'claim:another-caller');
        throw new Error('provider timeout');
      }),
    ).rejects.toThrow('provider timeout');
    expect(data.get(target)).toBe('claim:another-caller');
  });

  it('does not overwrite a claim that is no longer its own when the operation succeeds', async () => {
    const target = key('takeover-writes');
    const result = await rememberOnceRedis(target, 60, async () => {
      data.set(target, 'claim:another-caller');
      return { n: 1 };
    });
    expect(result).toEqual({ n: 1 });
    expect(data.get(target)).toBe('claim:another-caller');
  });

  it('refuses a second caller while the first is still running', async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = rememberOnceRedis(key('inflight'), 60, async () => {
      await held;
      return { n: 1 };
    });
    // A second caller finds the sentinel and waits; the first answers well inside the two-second window.
    const second = rememberOnceRedis(key('inflight'), 60, async () => ({ n: 2 }));
    await new Promise((resolve) => setTimeout(resolve, 100));
    release();
    const [a, b] = await Promise.all([first, second]);
    expect(a).toEqual({ n: 1 });
    expect(b).toEqual({ n: 1 });
  });

  it('refuses rather than running when the claim never produces an answer inside the window', async () => {
    // The sentinel is there and nothing will overwrite it: exactly what a caller sees while another process is mid-operation, and what it must not answer by
    // running the operation itself.
    await rememberOnceRedis(key('stuck'), 60, async () => {
      // Deliberately leaves a claim behind: the next line puts one there that nobody will ever answer.
      data.set(key('stuck'), 'claim:held-by-somebody-else');
      return { n: 1 };
    });
    data.set(key('stuck'), 'claim:held-by-somebody-else');
    let runs = 0;
    await expect(rememberOnceRedis(key('stuck'), 60, async () => ({ n: ++runs }))).rejects.toBeInstanceOf(IdempotencyInFlight);
    expect(runs).toBe(0);
  });
});
