import Redis from 'ioredis';
import { redisConnectionOptions } from '../shared/redis-options';
import { logger } from './logger';

/**
 * 079: `lazyConnect` so that importing this module does not open a connection by itself. A clinic install runs `SESSION_STORE=postgres` and has no Redis; without
 * this the process opened a socket and retried against a server that is not there, which is the "one service" promise defeated by an import. The client still
 * connects on the first command, so every caller behaves exactly as before.
 */
const redisClient = new Redis({
  ...redisConnectionOptions(),
  lazyConnect: true,
  retryStrategy(times) {
    return Math.min(times * 50, 2000);
  },
});

redisClient.on('connect', () => {
  logger.info('Redis client connected');
});

redisClient.on('error', (err) => {
  logger.error('Redis client error', { error: err.message });
});

export default redisClient;
