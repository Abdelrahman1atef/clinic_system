import Redis from 'ioredis';
import { redisConnectionOptions } from '../shared/redis-options';
import { logger } from './logger';

const redisClient = new Redis({
  ...redisConnectionOptions(),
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
