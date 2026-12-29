import prisma from '../../config/db';
import redis, { redisConfigured } from '../../config/redis';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { LIVE, type InstallationState } from './installation-state.rules';

/**
 * T039-01 (079 WP-05): what a recovered installation is allowed to do, and which sessions survive a restore.
 *
 * Two rules, both pure so the negative cases are tested without a database (the shape `rls-expectations.ts` uses):
 *
 *  - a **recovered** installation serves reads and refuses every write until it is activated (spec §19.5 steps 11-12: fencing is not
 *    available without the control plane, so the honest position is a read-only recovered copy rather than an implied hand-over);
 *  - a token issued **before the session epoch** is refused, so a restore cannot leave a session minted on the old host working against
 *    the new one (step 9).
 *
 * The state lives in `installation_states`, one row, and not in `platform_settings`: the application role holds no privilege there on purpose
 * (`db-roles.ts`, PLATFORM_ONLY_TABLES), and the state has to travel in the dump. Raw SQL rather than the generated client so this module
 * compiles and is reviewed without regenerating the client.
 */

// Re-exported so a caller imports one module. `allowedWhileRecovered` and `ALLOWED_WHILE_RECOVERED` belong here too: the global freeze
// middleware imports them from this module, and leaving them out was a TS2305 that no test could see (ts-jest runs with isolatedModules).
export { ALLOWED_WHILE_RECOVERED, allowedWhileRecovered, epochRefuses, isWrite, LIVE, readinessVerdict, recoveryRefusal } from './installation-state.rules';
export type { InstallationMode, InstallationState } from './installation-state.rules';

// How long each state is believed without asking again. A live clinic pays for one question in 30 seconds and not one per request; the cost is that arming a
// recovery can take that long to reach a process that holds `live`, which is why `recovery-arm` also invalidates the sessions.
//
// A state that refuses writes is not kept like that. `recovery-activate` runs in another process, a restore records that it is complete straight after it, and
// for as long as this one still believed `recovered` the clinic went on refusing saves: 30 seconds of it. So `recovered` is asked again every time - one row, on
// an installation that is waiting for a person - and `unknown` after two seconds, because there the question itself is what is failing.
const KEPT_MS: Record<InstallationState['mode'], number> = { live: 30_000, recovered: 0, unknown: 2_000 };
let cached: { at: number; state: InstallationState } | null = null;

export const readState = async (): Promise<InstallationState> => {
  if (cached !== null && Date.now() - cached.at < KEPT_MS[cached.state.mode]) return cached.state;
  return loadState();
};

/**
 * The state as the database has it now, cache or no cache.
 *
 * `readState`'s 30 seconds are a per-process cache, and the CLI that arms or activates a recovery is a different process: its `forgetCache()` cannot
 * reach this one. So for up to half a minute this process can hold `live` while the database says `recovered` - which is the window #1098 measured,
 * where `/health/ready` answered ready and the clinic's next save was refused. Readiness asks with this, because a readiness answer that can be half a
 * minute behind the thing it is answering about is not an answer.
 */
export const readStateNow = async (): Promise<InstallationState> => loadState();

const loadState = async (): Promise<InstallationState> => {
  try {
    const rows = await prisma.$queryRaw<InstallationState[]>`
      SELECT "mode", "armed_at", "session_epoch", "operator", "reason",
             "activated_at", "activated_by", "activation_reason"
      FROM "installation_states" WHERE "id" = 'installation'
    `;
    const state = rows[0] ?? LIVE;
    cached = { at: Date.now(), state };
    return state;
  } catch (err) {
    // The table is missing on an installation that has not migrated yet, and the database can be briefly unreachable. The mode is `unknown`,
    // and `recoveryRefusal` refuses every write for it (#206: a guard that cannot see its subject must not report that writing is fine).
    // Reads are still served - a clinic that can read is worth more than one that cannot, and a write cannot succeed without the database
    // anyway, so refusing costs nothing that was not already lost. Cached too, so an installation with no database (or a test process
    // without one) pays for one failed attempt per two seconds rather than one per request.
    cached = { at: Date.now(), state: { ...LIVE, mode: 'unknown' } };
    logger.warn('Could not read installation_states; writes are refused until it can be read again', { error: (err as Error).message });
    return { ...LIVE, mode: 'unknown' };
  }
};

/**
 * The role this process is connected as. The two CLIs that write the installation state must connect as the owner: the grants in `db-roles.ts`
 * take INSERT, UPDATE and DELETE away from both application roles, so a CLI run with the application's `DATABASE_URL` fails at the write - and
 * a database error, on the one procedure an operator runs in the worst week the clinic has had, is the wrong way to find out. The refusal says
 * which connection to use. `docs/operations/recovery.md` shows the invocation that works.
 */
export const currentRole = async (): Promise<string> => {
  const rows = await prisma.$queryRaw<{ role: string }[]>`SELECT current_user::text AS role`;
  return rows[0]?.role ?? 'unknown';
};

export const forgetCache = (): void => {
  cached = null;
};

/** Every session key the application writes (auth.constants.ts): the refresh session and its user index (`refresh:*`), and the idle marker. */
const SESSION_KEY_PATTERNS = ['refresh:*', 'auth:idle:*'];

/**
 * Deletes every session this installation holds in Redis. Redis is not part of a backup (audit C7-31), so a clean host starts with none —
 * but a restore into a machine whose Redis survived, or a restore that reused the old host's `.env`, would leave them working.
 */
export const purgeSessions = async (): Promise<number> => {
  // #310: on a profile whose sessions live in the database (`SESSION_STORE=postgres`) there is no Redis to walk. The call used to open a
  // connection to a server the profile says does not exist, retry until ioredis gave up, and pay roughly forty seconds of dead time on
  // every rehearsal - caught, so invisible. The epoch `arm()` writes is the whole fence there, and it is the durable one: the sessions the
  // restore replaced are in the dumped `auth_sessions` table, which a restore replaces wholesale, and Redis is not part of a backup at all.
  // #370: `!redisConfigured()` as well, for the same reason as the idempotency store: a `.env` whose two switches disagree must not send this walk at a
  // server the profile says does not exist.
  if (env.SESSION_STORE === 'postgres' || !redisConfigured()) {
    logger.info('recovery-arm: SESSION_STORE=postgres, so there is no Redis session store to purge; the session epoch is the fence');
    return 0;
  }
  let deleted = 0;
  for (const pattern of SESSION_KEY_PATTERNS) {
    let cursor = '0';
    do {
      const [next, keys] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 200);
      cursor = next;
      if (keys.length > 0) deleted += await redis.del(...keys);
    } while (cursor !== '0');
  }
  return deleted;
};

/**
 * Arms a recovered installation: writes the state, moves the session epoch to `now`, and deletes the sessions. Called by
 * `dist/cli/recovery-arm.js`, which `restore.sh --recovery` runs after the data load and before `verify-restore`.
 */
export const arm = async (input: { operator: string; reason: string }): Promise<InstallationState> => {
  const now = new Date();
  await prisma.$executeRaw`
    INSERT INTO "installation_states" ("id", "mode", "armed_at", "session_epoch", "operator", "reason", "updated_at")
    VALUES ('installation', 'recovered', ${now}, ${now}, ${input.operator}, ${input.reason}, ${now})
    ON CONFLICT ("id") DO UPDATE
      SET "mode" = 'recovered', "armed_at" = ${now}, "session_epoch" = ${now},
          "operator" = ${input.operator}, "reason" = ${input.reason}, "updated_at" = ${now}
  `;
  // Best effort, and deliberately not fatal: the epoch written above is the durable fence (it travels in the dump and refuses every token
  // minted before it), while the purge needs a Redis the restore container may not reach - on a clean host there is nothing to purge anyway.
  try {
    await purgeSessions();
  } catch (err) {
    logger.warn('recovery-arm could not purge Redis sessions; the session epoch still refuses every older token', {
      error: (err as Error).message,
    });
  }
  forgetCache();
  return {
    mode: 'recovered', armed_at: now, session_epoch: now, operator: input.operator, reason: input.reason,
    activated_at: null, activated_by: null, activation_reason: null,
  };
};

/**
 * T039-01 step 12, the owner's decision of 2026-12-17: activation is a **local procedure** on the recovered machine, recorded here with the
 * operator's name and reason. It is not a control — the row records a name it cannot verify, and anyone holding the disk and the key can
 * produce a "recovered" installation that looks authorised. What it does is make the hand-over deliberate, dated and attributable, and it
 * moves the session epoch again so every session minted while the installation was read-only is refused too.
 */
export const activate = async (input: { operator: string; reason: string }): Promise<InstallationState> => {
  const current = await readState();
  if (current.mode !== 'recovered') {
    throw new Error('this installation is not in recovery mode — there is nothing to activate');
  }
  const now = new Date();
  await prisma.$executeRaw`
    UPDATE "installation_states"
       SET "mode" = 'live', "session_epoch" = ${now}, "activated_at" = ${now},
           "activated_by" = ${input.operator}, "activation_reason" = ${input.reason}, "updated_at" = ${now}
     WHERE "id" = 'installation'
  `;
  try {
    await purgeSessions();
  } catch (err) {
    logger.warn('recovery-activate could not purge Redis sessions; the new epoch still refuses every older token', {
      error: (err as Error).message,
    });
  }
  forgetCache();
  return {
    mode: 'live', armed_at: current.armed_at, session_epoch: now, operator: current.operator, reason: current.reason,
    activated_at: now, activated_by: input.operator, activation_reason: input.reason,
  };
};
