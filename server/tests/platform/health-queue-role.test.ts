/**
 * 079 (#279): an installation whose queue has no role is not ready.
 *
 * In the postgres profile the driver refuses to start without `DATABASE_QUEUE_URL` - deliberately, rather than falling back to the bypass connection. That
 * refusal is right, but it has to reach the readiness probe too: an installation that serves requests and fails every job it accepts is worse than one that
 * says it is not ready, because nothing is watching the queue at 3 a.m.
 *
 * The module reads `QUEUE_DRIVER` at import, so each case re-imports it with the environment it is about.
 */
// A module marker: this file's only imports are type-level, and without it TypeScript treats the file as a global script, so `Health` and `load` collide
// with the same names in `health-session-store.test.ts` and the suite's `tsc` run fails with TS2300/TS2451 (found by CI on #302).
export {};

type Health = typeof import('../../src/shared/health');

const load = (driver: 'postgres' | 'redis', queueUrl: string | undefined): Health => {
  let health!: Health;
  jest.isolateModules(() => {
    process.env.QUEUE_DRIVER = driver;
    if (queueUrl) process.env.DATABASE_QUEUE_URL = queueUrl;
    else delete process.env.DATABASE_QUEUE_URL;
    process.env.SESSION_STORE = 'postgres';
    jest.doMock('../../src/config/db', () => ({ pingDatabase: async () => true }));
    jest.doMock('../../src/config/redis', () => ({ __esModule: true, default: { ping: async () => 'PONG' } }));
    jest.doMock('../../src/modules/auth/session-store', () => ({ sessionStore: () => ({ kind: 'postgres', ready: async () => true }) }));
    jest.doMock('../../src/shared/storage', () => ({ storage: () => ({ ready: async () => true }) }));
    health = require('../../src/shared/health');
  });
  return health;
};

afterEach(() => {
  jest.dontMock('../../src/config/db');
  jest.dontMock('../../src/config/redis');
  jest.dontMock('../../src/modules/auth/session-store');
  jest.dontMock('../../src/shared/storage');
  delete process.env.QUEUE_DRIVER;
  delete process.env.DATABASE_QUEUE_URL;
  delete process.env.SESSION_STORE;
});

describe('readiness reports a queue with no role (079 #279)', () => {
  it('is not ready when the postgres queue has no DATABASE_QUEUE_URL', async () => {
    await expect(load('postgres', undefined).checkReadiness()).resolves.toEqual(['queue']);
  });

  it('is ready when the queue has its own role', async () => {
    await expect(load('postgres', 'postgresql://app_queue@example/db').checkReadiness()).resolves.toEqual([]);
  });

  it('says nothing about the queue in the redis profile, which needs no such role', async () => {
    await expect(load('redis', undefined).checkReadiness()).resolves.toEqual([]);
  });
});
