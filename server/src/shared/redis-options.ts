import fs from 'fs';
import type { RedisOptions } from 'ioredis';
import { env } from '../config/env';
import { logger } from '../config/logger';

/**
 * D3 P2 (Redis anywhere; folds in OPS-10): the ONE connection builder - the shared client (`config/redis.ts`) and the queues
 * (`shared/queue.ts`) both spread it. Host, port, ACL user, password and database come from `env` (which reads `REDIS_URL` or the
 * individual variables); TLS is on for `REDIS_TLS=true` or a `rediss://` address, with the host name for the certificate check and an
 * optional CA file for a private authority. Nothing TLS-related is added by default, so the bundled Redis works as before.
 */
export const redisConnectionOptions = (): Pick<RedisOptions, 'host' | 'port' | 'username' | 'password' | 'db' | 'tls'> => ({
  host: env.REDIS_HOST,
  port: env.REDIS_PORT,
  ...(env.REDIS_USERNAME ? { username: env.REDIS_USERNAME } : {}),
  password: env.REDIS_PASSWORD,
  db: env.REDIS_DB,
  ...(env.REDIS_TLS ? { tls: { servername: env.REDIS_HOST, ...(env.REDIS_TLS_CA_FILE ? { ca: fs.readFileSync(env.REDIS_TLS_CA_FILE) } : {}) } } : {}),
});

/** What `checkEvictionPolicy` needs of a client - `ioredis` satisfies it; a test passes a fake. */
export interface ConfigReader {
  config(action: 'GET', parameter: string): Promise<unknown>;
}

/**
 * D3 P2: BullMQ (the audit trail, messages, billing ticks) needs `maxmemory-policy noeviction` - under any other policy Redis may drop
 * a queued job or a session to make room, silently. Managed Redis services often default to an evicting policy, so the start-up says
 * so. A service that forbids `CONFIG GET` (some do) is only mentioned at info level; nothing here ever stops the start.
 */
export const checkEvictionPolicy = async (client: ConfigReader, log: Pick<typeof logger, 'warn' | 'info'> = logger): Promise<'ok' | 'evicting' | 'unknown'> => {
  try {
    const reply = (await client.config('GET', 'maxmemory-policy')) as string[] | undefined;
    const policy = Array.isArray(reply) ? reply[1] : undefined;
    if (!policy) return 'unknown';
    if (policy === 'noeviction') return 'ok';
    log.warn(`Redis maxmemory-policy is "${policy}" - set it to noeviction: the queues and sessions live here and an evicting policy can drop them silently`, { redis_maxmemory_policy: policy });
    return 'evicting';
  } catch (err) {
    log.info('Redis maxmemory-policy could not be read (the service may forbid CONFIG) - make sure it is noeviction', { error: (err as Error).message });
    return 'unknown';
  }
};
