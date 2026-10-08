import { dateInZone, startOfDayInZone } from '../../src/shared/time';

/** MVP v1.17 §12 rule 27: *Drafts not issued* compares a draft's creation with the start of a local day of the organisation. */
describe('startOfDayInZone', () => {
  it('is local midnight east and west of UTC', () => {
    expect(startOfDayInZone('2026-10-06', 'Asia/Riyadh').toISOString()).toBe('2026-10-05T21:00:00.000Z');
    expect(startOfDayInZone('2026-10-06', 'America/New_York').toISOString()).toBe('2026-10-06T04:00:00.000Z');
    expect(startOfDayInZone('2026-10-06', 'UTC').toISOString()).toBe('2026-10-06T00:00:00.000Z');
  });

  it('falls on the day it names, and a minute earlier is the day before', () => {
    for (const zone of ['Asia/Riyadh', 'Asia/Dubai', 'Africa/Cairo', 'Europe/London', 'America/Los_Angeles']) {
      const start = startOfDayInZone('2026-03-29', zone);
      expect(dateInZone(start, zone)).toBe('2026-03-29');
      expect(dateInZone(new Date(start.getTime() - 60_000), zone)).toBe('2026-03-28');
    }
  });
});
