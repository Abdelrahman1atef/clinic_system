import Redis from 'ioredis';
import { env } from './env';
import { redisConnectionOptions } from '../shared/redis-options';
import { logger } from './logger';

/**
 * 079: `lazyConnect` so that importing this module does not open a connection by itself. A clinic install runs `SESSION_STORE=postgres` and has no Redis; without
 * this the process opened a socket and retried against a server that is not there, which is the "one service" promise defeated by an import. The client still
 * connects on the first command, so every caller behaves exactly as before.
 *
 * #360: and on that profile a command must **fail at once**, not wait for a server that is not there. `CACHE_STORE=none` is the local profile - the one service a
 * clinic's own machine has is its database - and `deploy/env.local.example` still carries the hosted `REDIS_HOST=redis`, so a lazy client that connects on first
 * use resolves a compose service name on a Windows machine: `getaddrinfo ENOTFOUND redis`, every three seconds, for as long as ioredis keeps retrying. The
 * unguarded callers on the sign-in path (`entitlement.service`, `announcement.service`) sat through those retries and `POST /auth/login` outlived its client's
 * 60-second timeout while `/health/ready` stayed green. A hang is the worst shape this can take: it looks like a slow clinic rather than a missing service.
 *
 * So on that profile every command is refused with a message that names the profile and the reason, and no socket is opened at all. Every caller on the request
 * path already catches a cache failure and falls back to the database (`shared/cache.ts` is the pattern); a refusal therefore costs one query rather than a
 * minute. The failure is not swallowed here - a caller that does not catch it must be fixed, not covered, which is why this rejects instead of returning null.
 */
const profileHasNoRedis = env.CACHE_STORE === 'none';

/**
 * #371: whether this installation has a Redis at all. A caller that can do its job without one asks this before it touches the client, so that "there is no
 * Redis here" is a decision it made rather than an exception thrown at it from inside a library call - which is what turned every 4xx into a 500 on the
 * Owner's machine: a counter in the error handler called `multi()`, the refusal arrived as a rejection inside ioredis's pipeline, and the answer the person
 * got was a reference number instead of "wrong e-mail or password".
 */
export const redisConfigured = (): boolean => !profileHasNoRedis;

/** Thrown instead of opening a socket when the profile has no Redis. The message is for a log line, and it names the profile and the reason. */
export class RedisNotInProfileError extends Error {
  constructor() {
    super(
      'this installation has no Redis (CACHE_STORE=none, the local profile): the clinic keeps its data in the database, so this command is a caller that ' +
        'should have fallen back to it rather than a service that is slow to answer',
    );
    this.name = 'RedisNotInProfileError';
  }
}

const redisClient = new Redis({
  ...redisConnectionOptions(),
  lazyConnect: true,
  // On the profile with no Redis: never queue a command behind a connection that will not happen, and never retry one. Both defaults are the reason the
  // sign-in hung; `enableOfflineQueue` is what makes a command issued while disconnected reject now instead of waiting.
  ...(profileHasNoRedis ? { enableOfflineQueue: false, maxRetriesPerRequest: 0 } : {}),
  retryStrategy(times) {
    if (profileHasNoRedis) return null;
    return Math.min(times * 50, 2000);
  },
});

if (profileHasNoRedis) {
  // Every ioredis command - `get`, `mget`, `set`, `del`, `scan`, `duplicate()`'s children - goes through `sendCommand`, so one override turns the whole client
  // into the refusal above. It rejects rather than throwing, so a caller that forgot a `try` gets an unhandled rejection it can see, not a synchronous throw
  // from inside a library call.
  const refuse = (): Promise<never> => Promise.reject(new RedisNotInProfileError());
  (redisClient as unknown as { sendCommand: typeof refuse }).sendCommand = refuse;
  // `duplicate()` builds a new instance from the options and copies nothing else, so the override above would not reach it and a duplicated client would dial.
  // `connect()` is the same door from the other side: an explicit connect on a profile with no Redis is a caller asking for a socket, and the honest answer is
  // the same refusal rather than a connection attempt whose failure arrives as an event.
  const duplicate = redisClient.duplicate.bind(redisClient);
  (redisClient as unknown as { duplicate: (...args: unknown[]) => unknown }).duplicate = (...args: unknown[]) => {
    const copy = duplicate(...(args as []));
    const overrides = copy as unknown as { sendCommand: typeof refuse; connect: typeof refuse };
    overrides.sendCommand = refuse;
    overrides.connect = refuse;
    return copy;
  };
  (redisClient as unknown as { connect: typeof refuse }).connect = refuse;
}

// Registered on both profiles, deliberately. On a profile with no Redis nothing should emit an `error` - every command is refused before a socket exists - but an
// EventEmitter that emits `error` with no listener throws, and a fix whose whole point is "never hang" must not replace the hang with a crash on the one path it
// did not predict. On the hosted profile these are the lines that were always here.
redisClient.on('connect', () => {
  logger.info('Redis client connected');
});

redisClient.on('error', (err) => {
  logger.error('Redis client error', { error: err.message });
});

export default redisClient;
