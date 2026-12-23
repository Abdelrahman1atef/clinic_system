import * as db from '../config/db';
import redisClient from '../config/redis';
import { env } from '../config/env';
import { backupFreshness } from './backup-heartbeat';
import { queueCounts } from './queue';

/**
 * 079 (WP-02 T019; §6.2, G18, G33): the eight conditions the installation has to distinguish, each diagnosed on its
 * own and reported as itself - not folded into one "offline" that leaves a clinic with nothing to act on.
 *
 * Three rules keep the answer usable and honest:
 *
 * - **A condition is never invented.** Where this installation has no signal for one, the state is `unknown` or
 *   `not_applicable` and the sentence names what is missing and which task owns it. A guessed `ok` is worse than an
 *   honest gap: it is the one answer a clinic will not check.
 * - **A condition never carries a secret.** No detail holds a connection string, a path, a hostname, a token or a
 *   patient. Redaction is part of the requirement (G33), so the test asserts the whole payload against it rather than
 *   trusting this file to be careful.
 * - **Readiness costs two pings per request.** `checkReadiness()` answers the dependency question and this answers the
 *   condition question, and both ask the database, because one is not derivable from the other: readiness says "can the
 *   application serve", this says "which condition holds". The `cacheMs` below is what keeps that affordable - remove
 *   it and every public probe becomes two queries.
 * - **State has a history.** Each condition carries `since` (when this state began) and `last_known` (the state
 *   before it), so a reader can tell a recovery from a condition that was always there, and a restart shows up as a
 *   `since` at boot rather than as a permanent `ok`.
 */

export const CONDITIONS = [
  'internet',
  'host',
  'database',
  'redis',
  'processing',
  'cloud_backup',
  'license_refresh',
  'external_provider',
] as const;
export type ConditionId = (typeof CONDITIONS)[number];

/**
 * `ok` - the condition does not hold. `degraded` - it holds in part and the clinic can still work. `unavailable` - it
 * holds. `not_applicable` - this installation cannot have it, and the sentence says why. `unknown` - there is no signal
 * for it here, and the sentence says what is missing.
 */
export type ConditionState = 'ok' | 'degraded' | 'unavailable' | 'not_applicable' | 'unknown';

export interface ConditionDiagnosis {
  condition: ConditionId;
  state: ConditionState;
  /** When this state began. */
  since: string;
  /** The state before this one, or null when this is the first answer since the process started. */
  last_known: ConditionState | null;
  /** One sentence for a person, redacted: what holds, or what would have to be true for it to hold. */
  detail: string;
}

export interface ConnectivityDiagnosis {
  diagnosed_at: string;
  conditions: ConditionDiagnosis[];
}

let timeoutMs = 2000;

/** Test-only: a probe that never answers is the case this bounds. */
export const setConnectivityTimeout = (ms: number): void => {
  timeoutMs = ms;
};

/** The endpoint is public and every probe costs a query, so an answer is reused for a few seconds - never in a test. */
let cacheMs = process.env.NODE_ENV === 'test' ? 0 : 3000;
let cached: { at: number; value: ConnectivityDiagnosis } | null = null;
export const setConnectivityCacheMs = (ms: number): void => {
  cacheMs = ms;
  cached = null;
};

interface Observation {
  state: ConditionState;
  detail: string;
}

const history = new Map<ConditionId, { state: ConditionState; since: number; lastKnown: ConditionState | null }>();

/** A restart is a new history, and that is the point: `since` at boot is how a reader sees one. */
export const resetConnectivityHistory = (): void => history.clear();

const record = (condition: ConditionId, observed: Observation, now: number): ConditionDiagnosis => {
  const previous = history.get(condition);
  if (!previous || previous.state !== observed.state) {
    history.set(condition, {
      state: observed.state,
      since: now,
      lastKnown: previous ? previous.state : null,
    });
  }
  const current = history.get(condition) as { state: ConditionState; since: number; lastKnown: ConditionState | null };
  return {
    condition,
    state: observed.state,
    since: new Date(current.since).toISOString(),
    last_known: current.lastKnown,
    detail: observed.detail,
  };
};

type Timed<T> = T | 'timeout' | 'failed';

const within = async <T>(fn: () => Promise<T>): Promise<Timed<T>> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), timeoutMs);
  });
  try {
    return await Promise.race([fn().catch(() => 'failed' as const), deadline]);
  } finally {
    if (timer) clearTimeout(timer);
  }
};

const ok = (detail: string): Observation => ({ state: 'ok', detail });
const degraded = (detail: string): Observation => ({ state: 'degraded', detail });
const unavailable = (detail: string): Observation => ({ state: 'unavailable', detail });
const notApplicable = (detail: string): Observation => ({ state: 'not_applicable', detail });
const unknown = (detail: string): Observation => ({ state: 'unknown', detail });

/** The stores the installation actually has: a local install keeps sessions and jobs in its own database. */
const usesRedis = (): boolean => env.SESSION_STORE === 'redis' || env.QUEUE_DRIVER === 'redis';

const diagnoseDatabase = async (): Promise<Observation> => {
  const answer = await within(() => db.pingDatabase());
  if (answer === true) return ok('the clinic database answered');
  if (answer === 'timeout') return unavailable('the clinic database did not answer in time');
  return unavailable('the clinic database did not answer');
};

const diagnoseRedis = async (): Promise<Observation> => {
  if (!usesRedis()) return notApplicable('this installation keeps sessions and background jobs in its own database, so it has no Redis to lose');
  const forSessions = env.SESSION_STORE === 'redis';
  const usedFor = forSessions ? 'sessions and background jobs' : 'background jobs';
  const answer = await within(() => redisClient.ping());
  if (answer === 'PONG') return ok('Redis answered');
  if (answer === 'timeout') return unavailable(`Redis did not answer in time, and this installation uses it for ${usedFor}`);
  return unavailable(`Redis did not answer, and this installation uses it for ${usedFor}`);
};

/**
 * Background processing is delayed when work is waiting and nothing is taking it. The counts come from the queue the
 * installation actually runs; a queue that cannot be read is `unknown`, not `ok` - the loud read that would make this
 * `unavailable` belongs to T018, which owns the driver.
 */
const diagnoseProcessing = async (): Promise<Observation> => {
  const counts = await within(() => queueCounts());
  if (counts === 'timeout' || counts === 'failed') return unknown('the queue could not be read, so the backlog cannot be judged');
  const queues = Object.values(counts);
  const failed = queues.reduce((total, queue) => total + (queue.failed ?? 0), 0);
  const waiting = queues.reduce((total, queue) => total + (queue.waiting ?? 0) + (queue.delayed ?? 0), 0);
  const active = queues.reduce((total, queue) => total + (queue.active ?? 0), 0);
  if (failed > 0) return degraded(`${failed} background job${failed === 1 ? ' has' : 's have'} failed and ${failed === 1 ? 'is' : 'are'} waiting for a retry`);
  if (waiting > 0 && active === 0) return degraded(`${waiting} background job${waiting === 1 ? ' is' : 's are'} waiting and none is running`);
  return ok('no background work is waiting');
};

const diagnoseCloudBackup = (): Observation => {
  const backup = backupFreshness();
  if (backup.state === 'fresh' && backup.outcome !== 'failed') return ok('the last backup finished and its record is current');
  if (backup.state === 'fresh') return degraded('the last backup finished but reported a failure');
  if (backup.state === 'stale') return degraded('the last backup is older than the expected interval');
  if (backup.state === 'not-configured') return notApplicable('no backup heartbeat is configured on this installation, so there is no backup to judge');
  return unknown('the backup record could not be read');
};

const diagnoseInternet = (): Observation => {
  if (env.DEPLOYMENT_PROFILE === 'local') return notApplicable('this is a local installation: nothing on it requires the internet');
  // A public readiness endpoint does not make outbound calls, so this cannot be answered from here without turning the
  // probe into traffic. The failing target is named under external_provider instead of guessed at here.
  return unknown('no outbound probe runs from this endpoint; a failing target is named under external_provider');
};

const diagnoseLicenseRefresh = (): Observation =>
  unknown('offline licence refresh is not part of this installation yet (WP-08 T033), so there is nothing to refresh and nothing to report');

const diagnoseExternalProvider = (): Observation => {
  const configured = [env.WHATSAPP_PROVIDER, env.SMS_PROVIDER, env.EMAIL_PROVIDER].filter((provider) => provider !== 'none' && provider !== 'log');
  if (configured.length === 0) return notApplicable('no external message provider is configured, so nothing outbound can fail');
  return unknown(`${configured.length} external message provider${configured.length === 1 ? ' is' : 's are'} configured and this endpoint does not call them; a delivery failure is reported where it happens`);
};

/** The eight conditions, each diagnosed on its own. */
export const diagnoseConnectivity = async (now = Date.now()): Promise<ConnectivityDiagnosis> => {
  if (cacheMs > 0 && cached && now - cached.at < cacheMs) return cached.value;
  const [database, redis, processing] = await Promise.all([diagnoseDatabase(), diagnoseRedis(), diagnoseProcessing()]);
  const observed: Record<ConditionId, Observation> = {
    internet: diagnoseInternet(),
    host: ok('this answer came from the clinic host itself'),
    database,
    redis,
    processing,
    cloud_backup: diagnoseCloudBackup(),
    license_refresh: diagnoseLicenseRefresh(),
    external_provider: diagnoseExternalProvider(),
  };
  const value: ConnectivityDiagnosis = {
    diagnosed_at: new Date(now).toISOString(),
    conditions: CONDITIONS.map((condition) => record(condition, observed[condition], now)),
  };
  if (cacheMs > 0) cached = { at: now, value };
  return value;
};
