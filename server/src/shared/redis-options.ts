import type { RedisOptions } from 'ioredis';
import { env } from '../config/env';

/**
 * D1 (audit OPS-10, C7-20): what both Redis connection builders (the shared client and the queues) add for a managed Redis - an ACL
 * user and TLS. Nothing is added by default, so the bundled Redis on the private network works as before.
 */
export const redisSecurityOptions = (): Pick<RedisOptions, 'username' | 'tls'> => ({
  ...(env.REDIS_USERNAME ? { username: env.REDIS_USERNAME } : {}),
  ...(env.REDIS_TLS ? { tls: { servername: env.REDIS_HOST } } : {}),
});
