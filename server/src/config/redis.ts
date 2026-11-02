import Redis from 'ioredis';
import { redisSecurityOptions } from '../shared/redis-options';
import { env } from './env';
import { logger } from './logger';

const redisClient = new Redis({
  host: env.REDIS_HOST,
  port: env.REDIS_PORT,
  password: env.REDIS_PASSWORD,
  ...redisSecurityOptions(),
  db: env.REDIS_DB,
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
