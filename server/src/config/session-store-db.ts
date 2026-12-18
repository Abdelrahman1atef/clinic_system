import { PrismaClient } from '@prisma/client';
import { env } from './env';

/**
 * 079: the client the session and rate-limit stores use.
 *
 * It connects as `app_session_store` - a role with `SELECT/INSERT/UPDATE/DELETE` on `auth_session_store` and `rate_limit_windows` and nothing else. That grant is
 * the **enforcement**: a cross-clinic read through these modules is impossible by privilege, not by a validator that has to keep being right, and the SQL guard in
 * the tests is a smoke alarm behind it.
 *
 * There is deliberately **no fallback**. A fallback to the bypass client would make the security property optional and silent: a deployment that forgot the
 * variable would keep working on an RLS-ignoring connection and nobody would find out. So the connection is absent without the variable, and asking for it fails
 * with a message naming what to set. The installer sets it, so a clinic install never sees this; a development machine gets one line telling it what to export.
 */
const client = env.DATABASE_SESSION_STORE_URL ? new PrismaClient({ datasourceUrl: env.DATABASE_SESSION_STORE_URL }) : null;

export const STORE_URL_VARIABLE = 'DATABASE_SESSION_STORE_URL';

/** Whether the stores have their own role configured. Health reports a deployment that does not as not-ready rather than serving on a wider connection. */
export const storeRunsOnOwnRole = (): boolean => client !== null;

/** The store connection, or a refusal that says what is missing. */
export const storeDb = (): PrismaClient => {
  if (!client) {
    throw new Error(
      `${STORE_URL_VARIABLE} is not set: the session and rate-limit stores connect as app_session_store and nothing else. ` +
        'Set it to the role\'s connection string (the installer provisions the role and sets this).',
    );
  }
  return client;
};
