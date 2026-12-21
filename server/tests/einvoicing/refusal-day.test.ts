import { refusalClaim } from '../../src/modules/clinic-einvoice/clinic-einvoice.report';

/**
 * #190: the certificate-refusal notice is "once a day", and the day is the clinic's, not UTC's. The claim used to be `now.toISOString().slice(0, 10)`, so a
 * clinic in Riyadh - three hours ahead of UTC - could be told twice within a quarter of an hour, once on either side of UTC midnight, and a clinic behind UTC
 * could miss a day's notice entirely. These are the two cases the issue names, plus the one that must not change: two units on one day stay apart.
 */
describe('the refusal notice is claimed once per clinic day (#190)', () => {
  const RIYADH = 'Asia/Riyadh';

  it('tells a Riyadh clinic once for two refusals a quarter of an hour apart', () => {
    const first = new Date('2026-12-20T23:50:00Z'); // 02:50 on the 21st in Riyadh
    const second = new Date('2026-12-21T00:05:00Z'); // 03:05 on the 21st in Riyadh
    expect(refusalClaim('unit-1', first, RIYADH)).toBe('unit-1:2026-12-21');
    expect(refusalClaim('unit-1', second, RIYADH)).toBe(refusalClaim('unit-1', first, RIYADH));
    // The UTC day is what split them, which is the defect: two different days, fifteen minutes apart.
    expect(first.toISOString().slice(0, 10)).not.toBe(second.toISOString().slice(0, 10));
  });

  it('tells it again on the clinic\'s next day', () => {
    const evening = new Date('2026-12-21T17:00:00Z'); // 20:00 local on the 21st
    const morning = new Date('2026-12-22T05:00:00Z'); // 08:00 local on the 22nd
    expect(refusalClaim('unit-1', evening, RIYADH)).toBe('unit-1:2026-12-21');
    expect(refusalClaim('unit-1', morning, RIYADH)).toBe('unit-1:2026-12-22');
  });

  it('keeps two units of the same clinic apart on one day', () => {
    const at = new Date('2026-12-21T09:00:00Z');
    expect(refusalClaim('unit-1', at, RIYADH)).not.toBe(refusalClaim('unit-2', at, RIYADH));
  });

  it('follows the clinic\'s own zone, not a fixed one', () => {
    const at = new Date('2026-12-21T23:30:00Z'); // 01:30 on the 22nd in Riyadh, 18:30 on the 21st in New York
    expect(refusalClaim('unit-1', at, RIYADH)).toBe('unit-1:2026-12-22');
    expect(refusalClaim('unit-1', at, 'America/New_York')).toBe('unit-1:2026-12-21');
  });
});
