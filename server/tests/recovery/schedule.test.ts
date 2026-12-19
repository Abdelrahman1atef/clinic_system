/**
 * 079 (WP-06): `clinic-recovery`'s schedule, which is the one `deploy/backup/crontab` already runs inside the Docker installation.
 *
 * The schedule is a value here rather than a loop, because the loop is the part that cannot be tested and the arithmetic is the part that goes wrong
 * quietly: an off-by-one at the hour boundary is one backup a day lost, and a schedule computed from the last *run* rather than the last *slot*
 * drifts later every time a run is slow.
 */

import { DAILY_UTC_HOUR, isDue, nextDue } from '../../src/recovery/schedule';

describe('the recovery service schedule', () => {
  it('is the crontab it replaces: on the UTC hour, and the 02:00 slot takes the daily copy', () => {
    const { due, daily } = nextDue(new Date('2026-12-19T16:20:00Z'));
    expect(due.toISOString()).toBe('2026-12-19T17:00:00.000Z');
    expect(daily).toBe(false);

    expect(DAILY_UTC_HOUR).toBe(2);
    expect(nextDue(new Date('2026-12-19T01:30:00Z')).daily).toBe(true);
    expect(nextDue(new Date('2026-12-19T01:30:00Z')).due.toISOString()).toBe('2026-12-19T02:00:00.000Z');
  });

  it('computes the next slot from the clock, not from the last run', () => {
    // A run that started at 17:00 and took forty minutes still leaves the next slot at 18:00. Computing from the finish would move every slot later
    // by however long the runs take, and after a slow day the hourly backup would be a two-hourly one.
    expect(nextDue(new Date('2026-12-19T17:40:00Z')).due.toISOString()).toBe('2026-12-19T18:00:00.000Z');
  });

  it('is strictly after the moment it is given', () => {
    // Exactly on the boundary is the moment the previous slot fired: returning it again would run the same slot twice.
    expect(nextDue(new Date('2026-12-19T02:00:00Z')).due.toISOString()).toBe('2026-12-19T03:00:00.000Z');
  });

  it('rolls over midnight and the month without a special case', () => {
    expect(nextDue(new Date('2026-12-31T23:10:00Z')).due.toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(nextDue(new Date('2026-12-31T23:10:00Z')).daily).toBe(false);
  });

  it('is due when the clock has reached the slot, and not before', () => {
    const slot = '2026-12-19T17:00:00.000Z';
    expect(isDue(slot, new Date('2026-12-19T16:59:59Z'))).toBe(false);
    expect(isDue(slot, new Date('2026-12-19T17:00:00Z'))).toBe(true);
    // A service that has just been installed has no slot recorded: it runs, rather than waiting for a slot that does not exist.
    expect(isDue(null, new Date('2026-12-19T17:00:00Z'))).toBe(true);
  });

  it('collapses the ticks a machine missed while it was off into one run', () => {
    // The clinic switches the machine off at 17:00 and on at 09:10 the next morning. Sixteen slots were missed. One run happens, and the next slot
    // is the coming hour: not sixteen runs at once, and not a queue of them either.
    const recorded = '2026-12-19T17:00:00.000Z';
    const now = new Date('2026-12-20T09:10:00Z');
    expect(isDue(recorded, now)).toBe(true);
    expect(nextDue(now).due.toISOString()).toBe('2026-12-20T10:00:00.000Z');
  });

  it('refuses a slot it cannot read instead of guessing one', () => {
    expect(() => isDue('not a date', new Date('2026-12-19T17:00:00Z'))).toThrow(/not a date/);
  });
});
