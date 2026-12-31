import { env } from '../config/env';
import { extendLock, isHeld, tryLock, unlock } from './lock';
import { runsWorkers, type ProcessRole } from './process-role';

/**
 * 079 (WP-02 T018; §23, gap G15): which responsibilities this installation owns, and the assertion that exactly one
 * process owns each.
 *
 * §23 assigns every registered queue a local responsibility and a cloud one. Until now the code had one switch -
 * `runsWorkers(PROCESS_ROLE)` - so a process either ran every scheduler or none, and the table in the plan was a
 * document rather than a decision. Two things followed from that, and both are defects:
 *
 * - **A clinic installation ran the platform's commercial billing.** §23 gives `subscription-billing` "None" locally,
 *   and `server.ts` started it anyway, because the switch does not know what a profile is.
 * - **Nothing stopped a second owner.** Two worker processes on one installation each started the same schedulers, and
 *   every job ran twice; the failure is invisible until a clinic has two of something.
 *
 * What this module does not do: it does not rename queues, change the driver, or touch `shared/queue.ts`. Ownership is
 * a decision made above the driver, which is also why it is safe beside the peer's queue work.
 */

/** The twelve registered responsibilities, in `REGISTERED_QUEUES` order (§23's table, one row each). */
export const RESPONSIBILITIES = [
  'accounting',
  'audit',
  'billing',
  'messages',
  'communication',
  'campaigns',
  'einvoices',
  'patient-imports',
  'usage',
  'trials',
  'tenant-lifecycle',
  'subscription-billing',
] as const;
export type Responsibility = (typeof RESPONSIBILITIES)[number];

export interface ResponsibilityRow {
  responsibility: Responsibility;
  /** The registered queue whose work it is. */
  queue: string;
  /** §23's local responsibility, in the plan's own words. */
  local: string;
  /**
   * Whether a local installation owns it at all. False only where §23 says "None" - and "None" is a decision about
   * commercial authority, not about capability: a clinic still bills its patients, it just does not renew the
   * platform's subscriptions.
   */
  local_owns: boolean;
  /** §23's cloud responsibility, in the plan's own words. */
  cloud: string;
}

/**
 * §23's table, transcribed. `tenant-lifecycle` is deliberately owned locally: the lifecycle worker carries more than
 * its name - additional-cost expiry among it - so switching it off in a clinic would remove required business
 * behaviour rather than a platform duty.
 */
export const RESPONSIBILITY_TABLE: readonly ResponsibilityRow[] = [
  { responsibility: 'accounting', queue: 'accounting', local: 'Local source-event recovery and posting', local_owns: true, cloud: 'Existing hosted clinics' },
  { responsibility: 'audit', queue: 'audit', local: 'Local durable audit delivery', local_owns: true, cloud: 'Existing hosted and platform audit' },
  { responsibility: 'billing', queue: 'billing', local: 'Local overdue and financial work', local_owns: true, cloud: 'Hosted clinic equivalent' },
  { responsibility: 'messages', queue: 'messages', local: 'Approved local orchestration', local_owns: true, cloud: 'Assigned external provider path' },
  { responsibility: 'communication', queue: 'communication', local: 'Local evaluation and cleanup', local_owns: true, cloud: 'Existing hosted automation' },
  { responsibility: 'campaigns', queue: 'campaigns', local: 'Local preparation and approved delivery', local_owns: true, cloud: 'Existing hosted campaigns' },
  { responsibility: 'einvoices', queue: 'einvoice', local: 'Local authoritative submission where configured', local_owns: true, cloud: 'Hosted clinic submissions' },
  { responsibility: 'patient-imports', queue: 'patient-imports', local: 'Local import and cleanup', local_owns: true, cloud: 'Hosted imports' },
  { responsibility: 'usage', queue: 'usage', local: 'Local calculations', local_owns: true, cloud: 'Approved commercial aggregation' },
  { responsibility: 'trials', queue: 'trials', local: 'Separate applicable local duties', local_owns: true, cloud: 'Subscription and trial ownership' },
  { responsibility: 'tenant-lifecycle', queue: 'tenant-lifecycle', local: 'Local permitted duties, including applicable expiry work', local_owns: true, cloud: 'Platform lifecycle and approved cloud behavior' },
  // §23: "None". A clinic does not renew the platform's subscriptions, and running that scheduler locally would bill
  // on behalf of an authority the installation does not have.
  { responsibility: 'subscription-billing', queue: 'subscription-billing', local: 'None', local_owns: false, cloud: 'Cloud commercial authority' },
];

export interface OwnershipContext {
  profile: 'hosted' | 'local';
  role: ProcessRole;
}

const rowOf = (responsibility: Responsibility): ResponsibilityRow => {
  const row = RESPONSIBILITY_TABLE.find((entry) => entry.responsibility === responsibility);
  if (!row) throw new Error(`job-ownership: ${responsibility} has no row in §23's table`);
  return row;
};

/** Whether this process owns one responsibility. An `api` process owns none of them, whatever the profile. */
export const ownsResponsibility = (responsibility: Responsibility, ctx: OwnershipContext): boolean => {
  if (!runsWorkers(ctx.role)) return false;
  return ctx.profile === 'local' ? rowOf(responsibility).local_owns : true;
};

/** Every responsibility this process owns, in registry order. */
export const ownedResponsibilities = (ctx: OwnershipContext): Responsibility[] =>
  RESPONSIBILITIES.filter((responsibility) => ownsResponsibility(responsibility, ctx));

const lockKey = (responsibility: Responsibility): string => `job-owner:${responsibility}`;

export interface OwnershipClaim {
  responsibilities: Responsibility[];
  /** The responsibilities whose lease was lost after the claim - the caller has been told to stop each one. */
  lost: () => Responsibility[];
  /** Releases every claim this process still holds. Safe to call twice. */
  release: () => Promise<void>;
}

export interface ClaimOptions {
  /** How long a claim survives without a renewal. A crashed worker's claim expires and the next one takes over. */
  leaseMs?: number;
  /** How often the claim is renewed - well inside the lease, so a slow renewal is not a lost claim. */
  renewMs?: number;
  /**
   * Called once for a responsibility whose lease could not be renewed. The claim is **gone**: `extendLock` answers
   * `false` when the token no longer holds the key, which means the lease expired and another process may already own
   * it. Continuing to run that responsibility beside the new owner is the failure this module exists to prevent - every
   * job twice, with no symptom until a clinic has two of something - so the caller stops it here.
   *
   * What "stop" means for work in flight: the caller closes that responsibility's queue, which lets a job already in
   * hand finish and takes nothing new. A job is never abandoned mid-transaction by this path.
   */
  onLost?: (responsibility: Responsibility, reason: 'expired' | 'error') => void;
  /**
   * How long a refused claim waits for the holder's lease to lapse before giving up. A lease outlives the process that
   * took it by design (that is what makes a crashed worker's work recoverable), so the first start after a crash or an
   * update is refused by a lease nobody is renewing any more. Treating that refusal as fatal is what leaves a clinic
   * with a worker that never comes back: the supervisor restarts it, the lease is still there, it dies again, and the
   * supervisor stops restarting it. Waiting one lease out is the difference between "starting" and "stopped for good".
   */
  claimWaitMs?: number;
}

const DEFAULT_LEASE_MS = 60_000;
const DEFAULT_RENEW_MS = 20_000;
/** Long enough to outlast one full lease plus a renewal interval, short enough not to hang a boot that is truly refused. */
const DEFAULT_CLAIM_WAIT_MS = 90_000;
const CLAIM_RETRY_MS = 5_000;

/**
 * Claims each responsibility this process owns, and refuses to start when another live process holds one.
 *
 * The claim is a lease, not a flag: a worker that dies stops renewing, the row expires, and the next start takes it
 * over with a log line rather than a manual clean-up. What it prevents is the case that has no symptom until it does -
 * two processes running the same scheduler, every job twice.
 */
export const claimResponsibilities = async (
  ctx: OwnershipContext,
  { leaseMs = DEFAULT_LEASE_MS, renewMs = DEFAULT_RENEW_MS, onLost, claimWaitMs = DEFAULT_CLAIM_WAIT_MS }: ClaimOptions = {},
): Promise<OwnershipClaim> => {
  const owned = ownedResponsibilities(ctx);
  const claimDeadline = Date.now() + claimWaitMs;
  const tokens = new Map<Responsibility, string>();
  const lost: Responsibility[] = [];
  const release = async (): Promise<void> => {
    const held = [...tokens];
    tokens.clear();
    await Promise.all(held.map(([responsibility, token]) => unlock(lockKey(responsibility), token).catch(() => false)));
  };

  for (const responsibility of owned) {
    let token = await tryLock(lockKey(responsibility), leaseMs);
    // A refusal is only fatal once the holder's lease has had its full life to lapse - see `claimWaitMs`.
    while (!token && Date.now() < claimDeadline) {
      await new Promise((resolve) => setTimeout(resolve, CLAIM_RETRY_MS));
      token = await tryLock(lockKey(responsibility), leaseMs);
    }
    if (!token) {
      // Give back what was taken before refusing: a half-claimed process must not hold the responsibilities it did
      // win, or the next attempt would fail on those instead of on the one that is genuinely taken.
      await release();
      throw new Error(
        `another live process already owns "${responsibility}": exactly one process may run each responsibility (§23, 079 WP-02 T018). ` +
          'Stop the other worker, or wait for its claim to expire.',
      );
    }
    tokens.set(responsibility, token);
  }

  const timer = setInterval(() => {
    for (const [responsibility, token] of [...tokens]) {
      void extendLock(lockKey(responsibility), token, leaseMs)
        .then((renewed) => {
          if (renewed) return;
          // `false` is `extendLock`'s own answer for "this token no longer holds the key": the lease lapsed and another
          // process may have taken it. A lease that cannot be renewed is not a lease.
          tokens.delete(responsibility);
          lost.push(responsibility);
          onLost?.(responsibility, 'expired');
        })
        .catch(() => {
          // An error is not proof of renewal either, so it is treated the same way rather than assumed harmless.
          tokens.delete(responsibility);
          lost.push(responsibility);
          onLost?.(responsibility, 'error');
        });
    }
  }, renewMs);
  // A renewal timer must not be the reason a process stays alive.
  timer.unref?.();

  return {
    responsibilities: owned,
    lost: () => [...lost],
    release: async () => {
      clearInterval(timer);
      await release();
    },
  };
};

/**
 * Whether any live process holds `responsibility`'s claim right now - the system's own record of "somebody is running this", as opposed to a guess from
 * timestamps. `null` when the store cannot be read, which is not the same answer as `false` and must not be treated as one: a caller that would act on "nobody
 * is running this" has to be able to tell "nobody is" from "I could not find out".
 */
export const responsibilityHeld = async (responsibility: Responsibility): Promise<boolean | null> => {
  try {
    return await isHeld(lockKey(responsibility));
  } catch {
    return null;
  }
};

/** The context this process runs in, read once so every caller decides the same way. */
export const processOwnershipContext = (): OwnershipContext => ({ profile: env.DEPLOYMENT_PROFILE, role: env.PROCESS_ROLE });
