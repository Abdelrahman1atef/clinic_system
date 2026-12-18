import { PrismaClient } from '@prisma/client';
import { env } from './env';

/**
 * 079: the client the session and rate-limit stores use.
 *
 * It connects as `app_session_store` - a role with `SELECT/INSERT/UPDATE/DELETE` on `auth_session_store` and `rate_limit_windows` and nothing else - when
 * `DATABASE_SESSION_STORE_URL` is set. That is the **enforcement**: a cross-clinic read through these modules is impossible by grant, not by a validator that has
 * to keep being right, and the SQL guard in the tests is a smoke alarm behind it.
 *
 * Without the variable it falls back to the bypass client, which is what the hosted profile runs today; that is a deployment not yet moved, not a permission.
 */
const client = env.DATABASE_SESSION_STORE_URL
  ? new PrismaClient({ datasourceUrl: env.DATABASE_SESSION_STORE_URL })
  : null;

/** The store connection: the dedicated role when configured, the audited bypass client otherwise. */
export const storeDb = (): PrismaClient => {
  if (client) return client;
  // Imported lazily so a deployment that has the role never constructs the bypass client for this path.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return (require('./db-bypass') as { default: PrismaClient }).default;
};

/** Whether the stores are running on their own role - the health payload and the tests ask. */
export const storeRunsOnOwnRole = (): boolean => client !== null;
