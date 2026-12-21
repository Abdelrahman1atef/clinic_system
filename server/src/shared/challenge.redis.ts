import type { Redis } from 'ioredis';
import type { ChallengeStore } from './challenge-store';

/**
 * 079 (#360): the hosted profile's challenge store, which is what `shared/challenge.ts` always was - the same six calls, moved behind the seam so the local
 * profile can put them in its database instead.
 *
 * Loaded lazily by `shared/challenge.ts`, so importing the module does not open a connection by itself; the same rule the session store and the queues follow.
 */
export const redisChallenges = (): ChallengeStore => {
  const client = (): Redis => (require('../config/redis') as { default: Redis }).default;
  return {
    kind: 'redis',
    async store(key, payload, ttlSeconds) {
      await client().set(key, JSON.stringify(payload), 'EX', ttlSeconds);
    },
    async storeIfAbsent(key, payload, ttlSeconds) {
      return (await client().set(key, JSON.stringify(payload), 'EX', ttlSeconds, 'NX')) === 'OK';
    },
    async find(key) {
      const raw = await client().get(key);
      return raw ? (JSON.parse(raw) as object) : null;
    },
    async update(key, payload) {
      // The remaining lifetime is kept, not extended - `TTL` then `SET EX` with what was left, exactly as the module did before the seam.
      const ttl = await client().ttl(key);
      if (ttl > 0) await client().set(key, JSON.stringify(payload), 'EX', ttl);
    },
    async consume(key) {
      const raw = await client().getdel(key);
      return raw ? (JSON.parse(raw) as object) : null;
    },
    async remove(key) {
      await client().del(key);
    },
    async sweepExpired() {
      // Redis expires on its own; there is nothing to sweep and this says so rather than pretending to have done work.
      return 0;
    },
  };
};
