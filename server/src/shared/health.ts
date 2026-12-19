/**
 * 026 (FR-017, contracts/endpoints.md *Health*): the three dependency checks behind `GET /health/ready` — database,
 * Redis and file storage, each capped at a short timeout so a hung dependency answers 503 instead of hanging the
 * probe. Pure orchestration: the actual checks live where they belong (`config/db.ts` `pingDatabase`,
 * `config/redis.ts`'s client, `shared/storage.ts` `FileStorage.ready`).
 */
import * as db from '../config/db';
import redisClient from '../config/redis';
import { env } from '../config/env';
import { sessionStore } from '../modules/auth/session-store';
import { storage } from './storage';

export type HealthDependency = 'database' | 'redis' | 'storage' | 'queue';

let timeoutMs = 2000;

/**
 * C3-04: the answer is kept for a few seconds - the endpoint is public, and with S3 storage every probe is a billable request. Under
 * test the cache is off (a test flips a dependency and asks again); a test of the cache turns it on with `setReadinessCacheMs`.
 */
let cacheMs = process.env.NODE_ENV === 'test' ? 0 : 3000;
let cached: { at: number; failing: HealthDependency[] } | null = null;
export const setReadinessCacheMs = (ms: number): void => {
  cacheMs = ms;
  cached = null;
};

/** Test-only override — production code never calls this (the contract fixes the timeout at 2 s). */
export const setHealthCheckTimeout = (ms: number): void => {
  timeoutMs = ms;
};

/** Races `fn` against the timeout; a rejection, a thrown error or a dependency slower than `timeoutMs` all count
 * as "not ready" — the probe never hangs waiting for a dependency that will not answer in time. */
const withTimeout = (fn: () => Promise<boolean>): Promise<boolean> =>
  Promise.race([
    fn().catch(() => false),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), timeoutMs)),
  ]);

const pingRedis = async (): Promise<boolean> => {
  const pong = await redisClient.ping();
  return pong === 'PONG';
};

/**
 * 079: the probe asks the store the install actually uses. In the local profile that is the database, so a Redis ping would report a dependency the install does
 * not have - a false alarm of exactly the kind the banner used to raise - while the store's own `ready()` does answer something the database probe does not: it
 * runs on the bypass connection the sign-in path uses.
 */
const sessionsInDatabase = env.SESSION_STORE === 'postgres';
const pingSessions = (): Promise<boolean> => (sessionsInDatabase ? sessionStore().ready() : pingRedis());

/** Returns the dependencies that failed or were too slow — an empty array means everything is ready. */
export const checkReadiness = async (): Promise<HealthDependency[]> => {
  if (cacheMs > 0 && cached && Date.now() - cached.at < cacheMs) return cached.failing;
  const failing = await probe();
  if (cacheMs > 0) cached = { at: Date.now(), failing };
  return failing;
};

/**
 * 079 (#279): a clinic install runs the queue in the database, as `app_queue`. Without that role's URL the queue cannot start at all - and the driver refuses
 * rather than falling back to a wider connection - so the installation is reported not-ready instead of serving and failing every job.
 */
const queueMissing = (): boolean => env.QUEUE_DRIVER === 'postgres' && !env.DATABASE_QUEUE_URL;

const probe = async (): Promise<HealthDependency[]> => {
  const [database, sessions, storageOk] = await Promise.all([
    withTimeout(() => db.pingDatabase()),
    withTimeout(pingSessions),
    withTimeout(() => storage().ready()),
  ]);
  const failing: HealthDependency[] = [];
  // With sessions in the database, a store that cannot answer is the database failing - not a second dependency that went missing.
  if (!database || (sessionsInDatabase && !sessions)) failing.push('database');
  if (!sessionsInDatabase && !sessions) failing.push('redis');
  if (!storageOk) failing.push('storage');
  if (queueMissing()) failing.push('queue');
  return failing;
};
