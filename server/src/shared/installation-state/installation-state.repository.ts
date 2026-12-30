import prisma from '../../config/db';
import { activationEvidence } from '../installation-transfer/activation';
import { keyStateOnDisk } from '../installation-identity/identity-key-disk';
import type { TransferState } from '../installation-transfer/installation-transfer';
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
/**
 * The two paths return different things, and the type says so rather than one shape carrying a null where a transfer would be. A same-host
 * restore has no transfer, so it has no downtime and no backup age to report: those fields are absent, not null, and nothing can dereference
 * a transfer that does not exist.
 */
export interface SameHostActivation {
  state: InstallationState;
  path: 'same-host';
  /** A transfer the caller cited on a same-host restore. Not used, and reported so the operator knows it was not. */
  ignoredTransferId: string | null;
}

export interface MoveActivation {
  state: InstallationState;
  path: 'move';
  /** The transfer this activation cites. */
  transferId: string;
  /** From the fence closing to this activation. Null when the record carries no fence instant, or an attestation stands in for one. */
  downtimeSeconds: number | null;
  /** How old the recovery point was when the transfer started. Null when the record did not carry it. */
  backupAgeSeconds: number | null;
}

export type ActivationResult = SameHostActivation | MoveActivation;

/**
 * Thrown when the activation committed and something after the commit failed. The transaction is the point of no return: the installation is
 * live, and a command that exits saying "failed" sends an operator to restore again onto a machine that is already serving. So this is not an
 * activation failure, it is a reporting failure, and the message says both facts in that order.
 */
export class ActivationCommittedError extends Error {
  constructor(detail: string) {
    super(
      'the installation is LIVE - the activation was committed - and this command could not finish reporting it: ' +
        `${detail}. Do not restore again: the clinic is already activated. Read "installation_states" to see who activated it and when, ` +
        'and the installation log for the record.'
    );
    this.name = 'ActivationCommittedError';
  }
}

/**
 * The exit code for an activation that did not return normally: 3 when the commit happened and only the reporting failed, 1 otherwise. One
 * place decides it, so the CLI cannot drift from the meaning of its own exit codes.
 */
export const activationExitCode = (err: unknown): number => (err instanceof ActivationCommittedError ? 3 : 1);

export const activate = async (
  input: {
    operator: string;
    reason: string;
    /**
     * The transfer the caller cites. Optional because the data decides which path this is: a same-host restore cites none, and a caller that
     * omits it on another installation's data is refused by the evidence rule rather than by a missing parameter.
     */
    transferId?: string;
    /** An operator's attestation that the old host was isolated. Recorded as an attestation, never as a fence timestamp. */
    attestedBy?: string;
    attestation?: string;
    /** The installation key file on this machine. Its presence and match is what makes a restore a same-host restore. */
    identityKeyFile?: string;
    /** The account this process runs as, for the sentence when the key is there and cannot be read. */
    runningAs?: string;
    /** Where this command looks for the key when nobody stated a path, for the sentence when none was found. */
    keyCandidates?: string[];
  },
  /**
   * The connection this runs on. The operator's, not the application role's: `installation_transfers` is owner-only, and the downtime is
   * written to it. The CLI already refuses a non-owner connection before it gets here (`ownerOnlyRefusal`), and a case in
   * `tests/transfer/activation-state.test.ts` passes an owner client explicitly so the wiring is proved rather than assumed.
   */
  db: Pick<typeof prisma, '$queryRaw' | '$transaction'> = prisma
): Promise<ActivationResult> => {
  const current = await readState();
  if (current.mode !== 'recovered') {
    throw new Error('this installation is not in recovery mode — there is nothing to activate');
  }

  // T132 slice 3: an activation cites the transfer that moved the clinic here, and the record has to name this computer in a state that
  // actually moved it. The rules and their sentences live in `shared/installation-transfer/activation.ts`; this reads what they need.
  // The application's clock is not used for either instant. `fence_closed_at` was written by the database when the promotion completed,
  // and the downtime is computed from `now()` in the same statement that writes it: two clocks would make the difference a measurement of
  // their disagreement rather than of the outage, and the CHECK that refuses a negative would turn a machine whose application clock runs a
  // few seconds behind into an activation refused by a constraint violation that has nothing to do with the clinic.
  const now = new Date();
  const identityRows = await db.$queryRaw<Array<{ identifier: string; public_key: string }>>`
    SELECT "identifier", "public_key" FROM "installation_identities" WHERE "id" = 'installation'`;
  const identity = identityRows[0]?.identifier ?? null;

  // The evidence that decides which path this is: does this machine hold the key for the identity the restored data carries? A restore onto
  // the computer the clinic came from holds it; a replacement does not, because the key never left the old machine. The answer is a fact
  // about the disk, not a flag the caller asserts - which is why the two paths cannot be chosen by leaving an argument out.
  //
  // Three of the five states are not answers about whose data this is: no key offered, a key file that does not exist, and a key file that
  // cannot be read. Only a key that was read and did not match means another computer, and the sentences say so, because an operator told
  // "another computer" on the strength of a typo records a transfer for a move that never happened.
  // The state comes from what the disk says about the file, not from whether a boolean call found it: `existsSync` answers false for a key that is
  // there in a directory this process may not traverse, which is the state a Windows clinic reaches when the grant does not name the account running
  // the restore. `probeKeyFile` answers three things and `keyStateFor` turns them into the five states.
  const key = keyStateOnDisk({
    hasIdentity: identityRows.length > 0,
    keyFile: input.identityKeyFile,
    identityPublicKey: identityRows[0]?.public_key ?? '',
  });
  const keyState = key.state;
  const keyError = key.keyError;
  const keyProblem = key.keyProblem;
  // Read the cited transfer first: the decision needs it, and on the same-host path it is not used at all.
  const transfers = input.transferId === undefined ? [] : await db.$queryRaw<Array<{
    id: string; from_installation: string; to_installation: string; state: string; fence_closed_at: Date | null; backup_age_seconds: number | null;
    isolation_attested_at: Date | null; isolation_attested_by: string | null;
  }>>`
    SELECT "id", "from_installation", "to_installation", "state", "fence_closed_at", "backup_age_seconds",
           "isolation_attested_at", "isolation_attested_by"
      FROM "installation_transfers" WHERE "id" = ${input.transferId}`;
  const row = transfers[0];
  // An attestation supplied now counts for the rule below, and is written in the same transaction that makes the installation live: the
  // evidence and the activation it authorises must not be able to disagree about whether the evidence existed.
  const attesting = input.attestedBy !== undefined && input.attestation !== undefined;
  const transfer = row === undefined ? null : {
    id: row.id,
    fromInstallation: row.from_installation,
    toInstallation: row.to_installation,
    state: row.state as TransferState,
    fenceClosedAt: row.fence_closed_at,
    backupAgeSeconds: row.backup_age_seconds,
    isolationAttestedAt: row.isolation_attested_at ?? (attesting ? now : null),
    isolationAttestedBy: row.isolation_attested_by ?? (attesting ? input.attestedBy : null),
  };
  const decision = activationEvidence({
    identity,
    keyState,
    keyFile: input.identityKeyFile,
    keyError,
    keyProblem,
    runningAs: input.runningAs,
    keyCandidates: input.keyCandidates,
    transfer,
    transferId: input.transferId ?? null,
  });
  if (decision.kind === 'refused') throw new Error(decision.sentence);
  // The one decision, used by everything below: validation has already run, the writes and the result both read `mode`. A same-host restore
  // that cited a transfer therefore writes nothing to that transfer and reports no downtime, because nothing moved and the row authorised a
  // different move.
  const mode = decision.mode;

  // A record with no observed isolation has no downtime, and its attestation does not become one: nobody observed the moment the old host
  // stopped, so the figure stays unknown rather than being inferred from when the record was completed. The rule is in `activationEvidence`,
  // and the number itself is computed by the database below, from the clock that wrote the fence.
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`
      UPDATE "installation_states"
         SET "mode" = 'live', "session_epoch" = now(), "activated_at" = now(),
             "activated_by" = ${input.operator}, "activation_reason" = ${input.reason}, "updated_at" = now()
       WHERE "id" = 'installation'
    `;
    // The downtime is written beside the activation, in the same transaction: a record that says the clinic is live but not how long it was
    // down is a promise with a number missing, and the two must not be able to disagree about when the clinic came back.
    if (mode === 'move' && attesting && row !== undefined && row.isolation_attested_at === null) {
      // Recorded as what it is: a named person, the moment they said it, and what they did. `downtime_seconds` is not derived from it.
      const attested = await tx.$executeRaw`
        UPDATE "installation_transfers"
           SET "isolation_attested_by" = ${input.attestedBy}, "isolation_attested_at" = ${now},
               "isolation_attestation" = ${input.attestation}, "updated_at" = ${now}
         WHERE "id" = ${input.transferId}`;
      if (attested !== 1) {
        throw new Error(
          `the activation could not record the isolation attestation on transfer ${input.transferId} (${attested} row(s)), so the evidence ` +
            'it was authorised by would be missing from the record'
        );
      }
    }
    // A same-host restore cites no transfer and records no downtime: nothing moved, so there is no outage to measure and no record to put it
    // on. That is the path the data decided, not one the caller skipped a flag to reach - and a transfer the caller cited anyway is not used.
    if (mode === 'same-host') return;
    // The downtime is computed here, by the database, from the same clock that wrote `fence_closed_at` and `activated_at`. Null when there is
    // no fence to measure from - an attested isolation has no observed moment, and an absent figure is honest where an inferred one is not.
    const written = await tx.$executeRaw`
      UPDATE "installation_transfers"
         SET "downtime_seconds" = CASE WHEN "fence_closed_at" IS NULL THEN NULL
                                       ELSE GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (now() - "fence_closed_at"))))::int END,
             "updated_at" = now()
       WHERE "id" = ${input.transferId}`;
    if (written !== 1) {
      throw new Error(
        `the activation wrote the installation state but not the transfer ${input.transferId} (${written} row(s)), so the downtime would ` +
          'be missing from the record that authorised it'
      );
    }
  });
  try {
    await purgeSessions();
  } catch (err) {
    logger.warn('recovery-activate could not purge Redis sessions; the new epoch still refuses every older token', {
      error: (err as Error).message,
    });
  }
  forgetCache();
  // Everything below runs after the commit, so nothing below may report a failure: the clinic is live, and the only honest outcome of a
  // problem here is a message that says the commit happened and the reporting did not.
  try {
    // Read back rather than return the application's guess: `activated_at`, `session_epoch` and the downtime were all written by the database's
    // clock, and a caller that printed the application's `now` would report an instant the record does not carry.
    const recorded = await db.$queryRaw<Array<{ activated_at: Date; session_epoch: Date }>>`
      SELECT s."activated_at", s."session_epoch"
        FROM "installation_states" s
       WHERE s."id" = 'installation'`;
    const after = recorded[0];
    const state = {
      mode: 'live', armed_at: current.armed_at, session_epoch: after?.session_epoch ?? now, operator: current.operator, reason: current.reason,
      activated_at: after?.activated_at ?? now, activated_by: input.operator, activation_reason: input.reason,
    } as InstallationState;
    if (mode === 'same-host') {
      // The data decided this path: nothing moved, so there is no transfer to read and none to report.
      return { state, path: 'same-host', ignoredTransferId: decision.ignoredTransferId };
    }
    // The two promises, returned as two numbers so the operator sees what was recorded rather than having to read the row back. They are
    // never added together and never reported as one figure: they are an outage and a data-loss window.
    const measured = await db.$queryRaw<Array<{ downtime_seconds: number | null }>>`
      SELECT "downtime_seconds" FROM "installation_transfers" WHERE "id" = ${decision.transferId}`;
    return {
      state,
      path: 'move',
      transferId: decision.transferId,
      downtimeSeconds: measured[0]?.downtime_seconds ?? null,
      backupAgeSeconds: transfer?.backupAgeSeconds ?? null,
    };
  } catch (err) {
    if (err instanceof ActivationCommittedError) throw err;
    throw new ActivationCommittedError((err as Error).message);
  }
};
