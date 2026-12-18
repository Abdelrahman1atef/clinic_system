/**
 * 079: with sessions in the database, the readiness probe must ask the store the install actually uses - and must not report Redis, which the local profile does
 * not run. A probe that answers 503 for a dependency the install does not have tells an operator something is broken when it is not, which is the same false alarm
 * the status banner raised before #262.
 *
 * The module reads `SESSION_STORE` at import, so each case re-imports it with the environment it is about.
 */
type Health = typeof import('../../src/shared/health');

const load = (store: 'postgres' | 'redis', storeReady: boolean, databaseUp: boolean, redisUp = true): Health => {
  let health!: Health;
  jest.isolateModules(() => {
    process.env.SESSION_STORE = store;
    jest.doMock('../../src/config/db', () => ({ pingDatabase: async () => databaseUp }));
    jest.doMock('../../src/config/redis', () => ({
      __esModule: true,
      default: { ping: async () => { if (!redisUp) throw new Error('connection refused'); return 'PONG'; } },
    }));
    jest.doMock('../../src/modules/auth/session-store', () => ({
      sessionStore: () => ({ kind: store, ready: async () => storeReady }),
    }));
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
  delete process.env.SESSION_STORE;
});

describe('readiness asks the session store the install uses', () => {
  it('with sessions in the database: a store that cannot answer is a database failure, and Redis is not mentioned', async () => {
    const health = load('postgres', false, true);
    await expect(health.checkReadiness()).resolves.toEqual(['database']);
  });

  it('with sessions in the database and the store answering: everything is ready', async () => {
    const health = load('postgres', true, true);
    await expect(health.checkReadiness()).resolves.toEqual([]);
  });

  it('with sessions in Redis: a dead Redis is still reported as Redis', async () => {
    const health = load('redis', true, true, false);
    await expect(health.checkReadiness()).resolves.toEqual(['redis']);
  });

  it('with sessions in Redis and Redis alive: ready', async () => {
    const health = load('redis', true, true, true);
    await expect(health.checkReadiness()).resolves.toEqual([]);
  });
});
