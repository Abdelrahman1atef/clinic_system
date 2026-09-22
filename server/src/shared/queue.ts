import type { ConnectionOptions } from 'bullmq';
import { env } from '../config/env';

/**
 * Background jobs run on Bull (BullMQ) over Redis (spec §2). Every queue gets its own connections
 * from these options; BullMQ requires maxRetriesPerRequest = null on worker connections.
 */
export const queueConnection = (): ConnectionOptions => ({
  host: env.REDIS_HOST,
  port: env.REDIS_PORT,
  password: env.REDIS_PASSWORD,
  db: env.REDIS_DB,
  maxRetriesPerRequest: null,
  enableOfflineQueue: false,
});

/** Queue names are suffixed by environment so a test run never touches development jobs. */
export const queueName = (base: string) => `${base}-${env.NODE_ENV}`;
