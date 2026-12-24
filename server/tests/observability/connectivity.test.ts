import request from 'supertest';
import app from '../../src/app';
import * as db from '../../src/config/db';
import { env } from '../../src/config/env';
import * as queue from '../../src/shared/queue';
import * as backup from '../../src/shared/backup-heartbeat';
import {
  CONDITIONS, diagnoseConnectivity, resetConnectivityHistory, setConnectivityCacheMs,
  type ConditionState,
} from '../../src/shared/connectivity';
import { setHealthCheckTimeout, setReadinessCacheMs } from '../../src/shared/health';
import { disconnectDb } from '../setup/db';

/**
 * 079 (WP-02 T019; §6.2, G18, G33): the eight conditions are diagnosed and reported separately, the readiness contract
 * is unchanged beside them, and the payload carries nothing a clinic would not want on a public endpoint.
 */
const STATES: ConditionState[] = ['ok', 'degraded', 'unavailable', 'not_applicable', 'unknown'];

describe('the eight §6.2 conditions (T019)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    setConnectivityCacheMs(3000); // the production default, so a test cannot leave the cache off for the next one
    setHealthCheckTimeout(2000);
    setReadinessCacheMs(0);
    resetConnectivityHistory();
  });

  afterAll(disconnectDb);

  beforeEach(() => {
    jest.spyOn(queue, 'queueCounts').mockResolvedValue({});
    // Most tests here are about the diagnosis, not about the cache, so they ask for a fresh one and say so.
    setConnectivityCacheMs(0);
  });

  it('reports all eight, each with a state, a timestamp and the state before it', async () => {
    const diagnosis = await diagnoseConnectivity([]);
    expect(diagnosis.conditions.map((entry) => entry.condition)).toEqual([...CONDITIONS]);
    for (const entry of diagnosis.conditions) {
      expect(STATES).toContain(entry.state);
      expect(Number.isNaN(Date.parse(entry.since))).toBe(false);
      expect(entry.detail.length).toBeGreaterThan(10);
      // The first answer since the process started has nothing before it.
      expect(entry.last_known).toBeNull();
    }
  });

  it('answers the condition that actually holds instead of a single offline', async () => {
    const original = { session: env.SESSION_STORE, queueDriver: env.QUEUE_DRIVER };
    const mutable = env as unknown as { SESSION_STORE: string; QUEUE_DRIVER: string };
    try {
      // On an installation that does use Redis, a database failure must not mark Redis unavailable beside it: each
      // condition is read off its own entry in the readiness answer, and this is the assertion that says so.
      mutable.SESSION_STORE = 'redis';
      mutable.QUEUE_DRIVER = 'redis';
      resetConnectivityHistory();
      const diagnosis = await diagnoseConnectivity(['database']);
      const byId = Object.fromEntries(diagnosis.conditions.map((entry) => [entry.condition, entry]));
      expect(byId.database.state).toBe('unavailable');
      expect(byId.redis.state).toBe('ok');
      expect(byId.host.state).toBe('ok');
      expect(byId.cloud_backup.state).not.toBe('unavailable');
    } finally {
      mutable.SESSION_STORE = original.session;
      mutable.QUEUE_DRIVER = original.queueDriver;
      resetConnectivityHistory();
    }
  });

  it('leaves the eight alone when only file storage failed, because storage is not one of them', async () => {
    // §6.2 names eight conditions and file storage is not among them: a storage failure is readiness's own `failing`
    // entry, which the caller already reports to the monitor. This pins the boundary instead of leaving it implicit.
    const diagnosis = await diagnoseConnectivity(['storage']);
    const byId = Object.fromEntries(diagnosis.conditions.map((entry) => [entry.condition, entry]));
    expect(byId.database.state).toBe('ok');
    expect(diagnosis.conditions.map((entry) => entry.condition)).toEqual([...CONDITIONS]);
  });

  it('reports Redis as itself on an installation that uses it, in both directions, and not at all on one that does not', async () => {
    const original = { session: env.SESSION_STORE, queueDriver: env.QUEUE_DRIVER };
    const mutable = env as unknown as { SESSION_STORE: string; QUEUE_DRIVER: string };
    const redisState = async (failing: Array<'database' | 'redis' | 'storage' | 'queue'>) =>
      (await diagnoseConnectivity(failing)).conditions.find((entry) => entry.condition === 'redis')?.state;
    try {
      mutable.SESSION_STORE = 'redis';
      mutable.QUEUE_DRIVER = 'redis';
      resetConnectivityHistory();
      expect(await redisState([])).toBe('ok');
      resetConnectivityHistory();
      expect(await redisState(['redis'])).toBe('unavailable');

      mutable.SESSION_STORE = 'postgres';
      mutable.QUEUE_DRIVER = 'postgres';
      resetConnectivityHistory();
      expect(await redisState([])).toBe('not_applicable');
      // And a readiness answer that names redis on an installation without one cannot flip it: the profile decides.
      resetConnectivityHistory();
      expect(await redisState(['redis'])).toBe('not_applicable');
    } finally {
      mutable.SESSION_STORE = original.session;
      mutable.QUEUE_DRIVER = original.queueDriver;
      resetConnectivityHistory();
    }
  });

  it('keeps the state it first saw, and records what it was before', async () => {
    const first = await diagnoseConnectivity([], 1_000_000);
    const since = first.conditions.find((entry) => entry.condition === 'database')?.since;

    const second = await diagnoseConnectivity(['database'], 2_000_000);
    const database = second.conditions.find((entry) => entry.condition === 'database');
    expect(database?.state).toBe('unavailable');
    expect(database?.last_known).toBe('ok');
    expect(database?.since).not.toBe(since);

    const third = await diagnoseConnectivity(['database'], 3_000_000);
    // Still unavailable: the state did not change, so its start time does not move.
    expect(third.conditions.find((entry) => entry.condition === 'database')?.since).toBe(database?.since);
  });

  it('reports a delayed backlog as degraded, and an unreadable queue as unknown rather than as fine', async () => {
    jest.spyOn(queue, 'queueCounts').mockResolvedValue({ communication: { waiting: 4, active: 0, delayed: 0, failed: 0 } });
    expect((await diagnoseConnectivity([])).conditions.find((entry) => entry.condition === 'processing')?.state).toBe('degraded');

    jest.spyOn(queue, 'queueCounts').mockRejectedValue(new Error('unreadable'));
    expect((await diagnoseConnectivity([])).conditions.find((entry) => entry.condition === 'processing')?.state).toBe('unknown');
  });

  it('reads the backup record rather than assuming one', async () => {
    jest.spyOn(backup, 'backupFreshness').mockReturnValue({ state: 'stale', at: null, age_seconds: 900, outcome: null, reason: null, clock_skew: false });
    expect((await diagnoseConnectivity([])).conditions.find((entry) => entry.condition === 'cloud_backup')?.state).toBe('degraded');

    jest.spyOn(backup, 'backupFreshness').mockReturnValue({ state: 'not-configured', at: null, age_seconds: null, outcome: null, reason: null, clock_skew: false });
    expect((await diagnoseConnectivity([])).conditions.find((entry) => entry.condition === 'cloud_backup')?.state).toBe('not_applicable');

    // #547: neither `ok` nor "could not be read" - nothing has run, so there is nothing to have read.
    jest.spyOn(backup, 'backupFreshness').mockReturnValue({ state: 'never-run', at: null, age_seconds: null, outcome: null, reason: null, clock_skew: false });
    expect((await diagnoseConnectivity([])).conditions.find((entry) => entry.condition === 'cloud_backup')).toMatchObject({
      state: 'unknown', detail: 'no backup has run on this installation yet, so there is no record to judge',
    });
  });

  it('reuses an answer inside the window, refreshes after it, and never reuses one across a changed dependency list', async () => {
    // The cache the module promises, measured rather than asserted from the constant.
    setConnectivityCacheMs(3000);
    const counts = jest.spyOn(queue, 'queueCounts').mockResolvedValue({});
    // 1.5 s apart, inside a 3 s window: the second answer is the first one.
    await diagnoseConnectivity([], 1_000_000);
    await diagnoseConnectivity([], 1_001_500);
    expect(counts).toHaveBeenCalledTimes(1);

    // 3.001 s after the answer was stored, so the window has passed and the queue is read again.
    await diagnoseConnectivity([], 1_003_001);
    expect(counts).toHaveBeenCalledTimes(2);

    // A changed readiness answer is a different question, so it cannot be answered from the cache.
    await diagnoseConnectivity(['database'], 1_003_002);
    expect(counts).toHaveBeenCalledTimes(3);
  });

  it('adds the conditions to the readiness answer without changing the contract beside them', async () => {
    const ready = await request(app).get('/health/ready');
    expect(ready.status).toBe(200);
    expect(ready.body).toMatchObject({ status: 'success', data: { status: 'ready' } });
    expect(ready.body.data.conditions.map((entry: { condition: string }) => entry.condition)).toEqual([...CONDITIONS]);
    expect(typeof ready.body.data.diagnosed_at).toBe('string');

    jest.spyOn(db, 'pingDatabase').mockRejectedValue(new Error('down'));
    setReadinessCacheMs(0);
    const notReady = await request(app).get('/health/ready');
    expect(notReady.status).toBe(503);
    // The contract a monitor already depends on is unchanged; the conditions sit beside it.
    expect(notReady.body.error).toMatchObject({ status: 'not_ready', failing: ['database'] });
    expect(notReady.body.error.conditions.map((entry: { condition: string }) => entry.condition)).toEqual([...CONDITIONS]);
    expect(notReady.body.error.conditions.find((entry: { condition: string }) => entry.condition === 'database').state).toBe('unavailable');
  });

  it('carries no connection string, path, address, token or patient identifier', async () => {
    const res = await request(app).get('/health/ready');
    const payload = JSON.stringify(res.body);
    // Case-insensitive on purpose: a future sentence will say "PostgreSQL", not "postgres", and a redaction check that
    // only catches the spelling the fixtures happen to use is a check that stops working the day it matters.
    //
    // A driver or product *name* is not a leak - "Redis did not answer" is the diagnosis a clinic needs. What must
    // never appear is the connection that reaches it: a scheme, a user@host, a path, a token or an identifier.
    expect(payload).not.toMatch(/:\/\//i);                      // any scheme: a connection string or a URL
    expect(payload).not.toMatch(/@/);                           // a user@host
    expect(payload).not.toMatch(/\/(home|users|var|tmp|etc)\//i);  // a filesystem path
    expect(payload).not.toMatch(/[A-Za-z0-9_-]{32,}/);           // a token, key or hash pasted in
    expect(payload).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/i);    // a uuid, which is how a patient or tenant id looks
    // And nothing left in the payload may reconstruct the connection the sentence avoids: no address, no host name, no
    // port. This is the half a scheme-only check misses.
    expect(payload).not.toMatch(/\b\d{1,3}(\.\d{1,3}){3}\b/);      // an IPv4 address
    expect(payload).not.toMatch(/\b[a-z0-9-]+\.(local|lan|internal|clinic)\b/i); // a host name
    expect(payload).not.toMatch(/:\d{4,5}\b/);                     // a port
  });
});
