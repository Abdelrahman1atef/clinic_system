import fs from 'fs';
import path from 'path';
import { REGISTERED_QUEUES } from '../../src/shared/queue';
import {
  RESPONSIBILITIES, RESPONSIBILITY_TABLE, claimResponsibilities, ownedResponsibilities, ownsResponsibility,
  type OwnershipClaim, type OwnershipContext,
} from '../../src/shared/job-ownership';
import * as lock from '../../src/shared/lock';
import { disconnectDb } from '../setup/db';

/**
 * 079 (WP-02 T018; §23, gap G15): the plan's ownership table is a decision the code makes, not a document beside it -
 * every registered queue has exactly one responsibility, a local installation owns the ones §23 gives it and not the
 * ones it does not, and a second process claiming a responsibility is refused at startup.
 */
describe('job ownership (§23, T018)', () => {
  const local: OwnershipContext = { profile: 'local', role: 'worker' };
  const hosted: OwnershipContext = { profile: 'hosted', role: 'worker' };

  afterAll(disconnectDb);

  it('gives every registered queue exactly one responsibility, and every responsibility one queue', () => {
    const queues = RESPONSIBILITY_TABLE.map((row) => row.queue).sort();
    expect(queues).toEqual([...REGISTERED_QUEUES].sort());
    expect(new Set(queues).size).toBe(queues.length);
    expect(RESPONSIBILITY_TABLE.map((row) => row.responsibility).sort()).toEqual([...RESPONSIBILITIES].sort());
  });

  it('does not give a local installation the platform commercial billing, and does give it the lifecycle worker', () => {
    // The defect this package exists for: §23 says "None" for subscription-billing locally, and the code started it
    // anyway because the only switch was the process role.
    expect(ownsResponsibility('subscription-billing', local)).toBe(false);
    expect(ownsResponsibility('subscription-billing', hosted)).toBe(true);
    expect(ownedResponsibilities(local)).not.toContain('subscription-billing');

    // The other direction, and the reason this is not "turn the workers off locally": the lifecycle worker carries
    // additional-cost expiry, which is required business behaviour. A local install must keep it.
    expect(ownsResponsibility('tenant-lifecycle', local)).toBe(true);
    expect(ownsResponsibility('tenant-lifecycle', hosted)).toBe(true);
  });

  it('gives an api process no responsibilities, whatever the profile', () => {
    expect(ownedResponsibilities({ profile: 'local', role: 'api' })).toEqual([]);
    expect(ownedResponsibilities({ profile: 'hosted', role: 'api' })).toEqual([]);
  });

  it('gates the schedulers in server.ts on ownership, not on the process role', () => {
    const source = fs.readFileSync(path.resolve(__dirname, '../../src/server.ts'), 'utf8');
    // The role switch survives in exactly two places: the line that logs the role, and the boot chores that touch every
    // organisation. A third one is a scheduler deciding for itself again - which is how subscription-billing came to
    // run on a clinic installation.
    const roleSwitch = source.match(/runsWorkers\(env\.PROCESS_ROLE\)/g) ?? [];
    expect(roleSwitch.length).toBe(2);
    expect(source).toContain('claimResponsibilities');
  });

  describe('the claim', () => {
    let held: OwnershipClaim | undefined;
    afterEach(async () => {
      await held?.release();
      held = undefined;
      jest.restoreAllMocks();
    });

    it('refuses a second process that would own the same responsibility', async () => {
      held = await claimResponsibilities(local, { leaseMs: 30_000, renewMs: 10_000 });
      expect(held.responsibilities).toContain('accounting');
      // `claimWaitMs: 0` keeps this the "refused" case; the waiting is the next test's subject.
      await expect(claimResponsibilities(local, { leaseMs: 30_000, renewMs: 10_000, claimWaitMs: 0 })).rejects.toThrow(
        /already owns "accounting": exactly one process may run each responsibility/,
      );
    });

    it('waits out a lease nobody is renewing instead of dying on it', async () => {
      // A killed worker leaves its lease behind for its full life. The first start after a crash or an update is
      // refused by it, and exiting there is what left a clinic with a worker the supervisor had stopped restarting.
      held = await claimResponsibilities(local, { leaseMs: 150, renewMs: 10_000 });
      expect(held.responsibilities).toContain('accounting');
      const next = await claimResponsibilities(local, { leaseMs: 30_000, renewMs: 10_000, claimWaitMs: 20_000 });
      try {
        expect(next.responsibilities).toContain('accounting');
      } finally {
        await next.release();
      }
    });

    it('lets the next process in once the first releases', async () => {
      held = await claimResponsibilities(local, { leaseMs: 30_000, renewMs: 10_000 });
      await held.release();
      held = await claimResponsibilities(local, { leaseMs: 30_000, renewMs: 10_000 });
      expect(held.responsibilities).toContain('accounting');
    });

    it('tells the caller to stop a responsibility whose lease cannot be renewed', async () => {
      // `extendLock` answers false when the token no longer holds the key, which means the lease lapsed and another
      // process may own the responsibility now. Discarding that answer is how two owners run every job twice.
      const lost: Array<[string, string]> = [];
      jest.spyOn(lock, 'extendLock').mockResolvedValue(false);
      held = await claimResponsibilities(local, {
        leaseMs: 30_000,
        renewMs: 5,
        onLost: (responsibility, reason) => lost.push([responsibility, reason]),
      });
      await new Promise((resolve) => setTimeout(resolve, 80));
      expect(lost.length).toBeGreaterThan(0);
      expect(lost[0][1]).toBe('expired');
      expect(held.lost()).toContain(lost[0][0]);
    });
  });
});
