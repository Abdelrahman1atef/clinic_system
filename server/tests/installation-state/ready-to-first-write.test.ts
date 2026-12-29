import request from 'supertest';
import app from '../../src/app';
import prisma from '../../src/config/db';
import * as db from '../../src/config/db';
import redis from '../../src/config/redis';
import { closeAudit } from '../../src/modules/audit/audit.queue';
import { closeMessages } from '../../src/modules/message/message.queue';
import * as connectivity from '../../src/shared/connectivity';
import { setReadinessCacheMs } from '../../src/shared/health';
import * as platformErrors from '../../src/shared/platform-errors';
import { forgetCache } from '../../src/shared/installation-state/installation-state.repository';
import { LIVE } from '../../src/shared/installation-state/installation-state.rules';
import { setStorage } from '../../src/shared/storage';

/**
 * 079 WP-05 (#1098, #1129): the first save after "ready", and after a restore that says it is complete.
 *
 * The write guard keeps the installation state in the process. `readiness-window.test.ts` holds readiness to the database's answer; these cases ask readiness and
 * then write, through the whole application, and hold the two answers together. The last group writes without asking first, because a restore does not ask: it
 * activates the clinic from another process and records that it is complete.
 *
 * The database is a stand-in so its answer can change between two requests. The cache, the guard, the readiness check and the routes are the shipped ones.
 */
jest.mock('../../src/config/db', () => ({ __esModule: true, ...jest.requireActual('../../src/config/db'), default: { $queryRaw: jest.fn() }, pingDatabase: jest.fn() }));

const query = prisma.$queryRaw as unknown as jest.Mock;
const ping = db.pingDatabase as unknown as jest.Mock;
const START = Date.parse('2026-12-29T06:06:04.000Z');
let clock = START;

const recovered = { ...LIVE, mode: 'recovered', armed_at: new Date(START), session_epoch: new Date(START), operator: 'Dr. Sami', reason: 'replacement machine' };
const live = { ...recovered, mode: 'live', activated_at: new Date(START + 1000) };

/** What a monitor hears, and what a write then finds. A write that gets past the freeze is refused for having no session, which is 401 and not 503. */
const ask = async () => {
  const ready = await request(app).get('/health/ready');
  const write = await request(app).post('/api/v1/patients').send({});
  return { ready: ready.status === 200, failing: ready.body.error?.failing ?? [], accepted: write.status !== 503, write: write.status };
};

/** Asks once a second and returns the seconds at which readiness promised a write that was refused, and the first second a write was accepted. */
const watch = async (seconds: number) => {
  const broken: number[] = [];
  let acceptedAt: number | null = null;
  let readyAt: number | null = null;
  for (let second = 0; second <= seconds; second += 1) {
    const answer = await ask();
    if (answer.ready && !answer.accepted) broken.push(second);
    if (answer.accepted && acceptedAt === null) acceptedAt = second;
    if (answer.ready && readyAt === null) readyAt = second;
    clock += 1000;
  }
  return { broken, acceptedAt, readyAt };
};

beforeEach(() => {
  clock = START;
  jest.spyOn(Date, 'now').mockImplementation(() => clock);
  // Redis answers the readiness ping and refuses everything else at once: the limiter in front of the write fails open, and no case depends on a server.
  jest.spyOn(redis, 'sendCommand').mockImplementation(() => Promise.reject(new Error('no Redis in this suite')));
  jest.spyOn(redis, 'ping').mockResolvedValue('PONG');
  jest.spyOn(platformErrors, 'countServerError').mockImplementation(() => undefined); // counts every 5xx in Redis, without waiting for the answer
  setStorage({ put: async () => undefined, open: async () => null, remove: async () => undefined, ready: async () => true });
  ping.mockResolvedValue(true);
  query.mockResolvedValue([LIVE]);
  forgetCache();
  // The eight conditions beside the answer have their own suite, and one of them would open the queue's connection.
  jest.spyOn(connectivity, 'diagnoseConnectivity').mockResolvedValue({ diagnosed_at: new Date(START).toISOString(), conditions: [] });
  setReadinessCacheMs(3000); // the shipped value: under test it is off, and a cached "ready" is part of what is being asked
});
afterEach(() => {
  jest.restoreAllMocks();
  setReadinessCacheMs(0);
  setStorage(null);
  forgetCache();
});
afterAll(async () => {
  await closeAudit();
  await closeMessages();
  redis.disconnect();
});

describe('GET /health/ready says ready only when a write is accepted (#1098)', () => {
  it('is ready on a live installation, and a write gets past the freeze', async () => {
    expect(await ask()).toEqual({ ready: true, failing: [], accepted: true, write: 401 });
  });

  it('is not ready on a recovered installation, and says which', async () => {
    query.mockResolvedValue([recovered]);
    expect(await ask()).toEqual({ ready: false, failing: ['installation_state'], accepted: false, write: 503 });
  });

  it('is not ready when the state cannot be read, although the database answers', async () => {
    // A missing migration: the freeze refuses every write for it, so readiness has to say so on its own - no dependency is down to say it instead.
    query.mockRejectedValue(new Error('relation "installation_states" does not exist'));
    expect(await ask()).toEqual({ ready: false, failing: ['installation_state'], accepted: false, write: 503 });
  });

  it('never promises a write that is refused while an activation reaches the process', async () => {
    query.mockResolvedValue([recovered]);
    expect((await ask()).accepted).toBe(false); // the process now holds "recovered"
    query.mockResolvedValue([live]); // `recovery-activate` ran, in another process
    const seen = await watch(35);
    expect(seen.broken).toEqual([]);
    // And the wait is short enough to be a wait: a person who activates a clinic should not have to be told about a cache.
    expect(seen.acceptedAt).toBeLessThanOrEqual(3);
    expect(seen.readyAt).toBe(seen.acceptedAt);
  });

  it('never promises a write that is refused after the database comes back', async () => {
    query.mockRejectedValue(new Error('the database system is starting up'));
    ping.mockResolvedValue(false);
    const down = await ask();
    expect([down.ready, down.failing, down.accepted]).toEqual([false, ['database', 'installation_state'], false]);
    query.mockResolvedValue([LIVE]);
    ping.mockResolvedValue(true);
    const seen = await watch(35);
    expect(seen.broken).toEqual([]);
    expect(seen.acceptedAt).toBeLessThanOrEqual(3);
  });

  it('does not keep an earlier "ready" once writes are refused', async () => {
    expect((await ask()).ready).toBe(true);
    query.mockResolvedValue([recovered]);
    const seen = await watch(35);
    expect(seen.broken).toEqual([]);
    expect((await ask()).ready).toBe(false);
  });
});

describe('a save that nobody asked readiness about first', () => {
  const save = async (): Promise<number> => (await request(app).post('/api/v1/patients').send({})).status;
  /** The first second, from now, at which a save gets past the guard. Null when it is still refused after 35. */
  const acceptedAfter = async (): Promise<number | null> => {
    for (let second = 0; second <= 35; second += 1) {
      if ((await save()) !== 503) return second;
      clock += 1000;
    }
    return null;
  };

  it('is accepted at once after a restore activates the clinic', async () => {
    query.mockResolvedValue([recovered]);
    expect(await save()).toBe(503); // somebody tried while it was read-only, so the process holds "recovered"
    query.mockResolvedValue([live]);
    expect(await acceptedAfter()).toBe(0);
  });

  it('is accepted within two seconds of the database coming back', async () => {
    query.mockRejectedValue(new Error('the database system is starting up'));
    expect(await save()).toBe(503);
    query.mockResolvedValue([LIVE]);
    expect(await acceptedAfter()).toBeLessThanOrEqual(2);
  });

  it('costs a live clinic one question in thirty seconds, not one per save', async () => {
    query.mockClear();
    for (let second = 0; second < 30; second += 1) {
      await save();
      clock += 1000;
    }
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('costs a database that is away one question in two seconds, not one per save', async () => {
    query.mockRejectedValue(new Error('the database system is starting up'));
    query.mockClear();
    for (let tried = 0; tried < 10; tried += 1) await save();
    expect(query).toHaveBeenCalledTimes(1);
  });
});
