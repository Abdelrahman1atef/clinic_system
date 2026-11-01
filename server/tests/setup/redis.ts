import redis from '../../src/config/redis';

/**
 * Finish plan B3: a test that resets rate-limit counters with `flushdb()` also deletes the signed-in tests' session state (the
 * refresh tokens and, since B2, the idle marker) - so the tokens it holds answer 401. This clears everything else and leaves those.
 */
const SESSION_PREFIXES = ['refresh:', 'auth:idle:', 'auth:revoked-before:'];

export const flushExceptSessions = async (): Promise<void> => {
  const stream = redis.scanStream({ count: 200 });
  for await (const keys of stream as AsyncIterable<string[]>) {
    const doomed = keys.filter((key) => !SESSION_PREFIXES.some((prefix) => key.startsWith(prefix)));
    if (doomed.length) await redis.del(...doomed);
  }
};
