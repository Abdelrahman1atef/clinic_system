import type { ConnectionOptions } from 'bullmq';
import { redisConnectionOptions } from './redis-options';
import { installationId } from '../config/env';

/**
 * Background jobs run on Bull (BullMQ) over Redis in the hosted profile (spec §2). Every queue gets its own connections from these options; BullMQ requires
 * `maxRetriesPerRequest = null` on worker connections. 079 (#269): this file exists so both the facade and the Redis driver can read it without importing each other.
 */
export const queueConnection = (): ConnectionOptions => ({
  ...redisConnectionOptions(),
  maxRetriesPerRequest: null,
  enableOfflineQueue: false,
});

/**
 * Queue names are suffixed by the installation, not by the environment (079 WP-02 T016-02): a test run must not touch development jobs, and two installations must
 * not take each other's. `installationId` answers both - it is the environment name for a hosted or test run, which is the value these names already carried, and an
 * id of the installation's own for a local one.
 */
export const queueName = (base: string) => `${base}-${installationId}`;
