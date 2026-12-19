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
      // Deliberately leaves the sentinel behind: this call's answer write is what the next line removes.
      data.set(key('stuck'), '__idempotency_in_flight__');
      return { n: 1 };
    });
    data.set(key('stuck'), '__idempotency_in_flight__');
    let runs = 0;
    await expect(rememberOnceRedis(key('stuck'), 60, async () => ({ n: ++runs }))).rejects.toBeInstanceOf(IdempotencyInFlight);
    expect(runs).toBe(0);
  });
});
