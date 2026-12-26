import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles, loginAs, seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { billingWrites, fixClock, localInstant, newPatient, realClock } from './fixtures';

/**
 * 079 WP-13 T081-03 (COMM-10): a period beyond one day.
 *
 * The week and the month are the same composition over the periods the reports already accept - not a second arithmetic - so what these cases prove is
 * that the composition adds up exactly where the reports add up, and **stops being a sum where a figure is not one**:
 *
 * - money over a period is additive: a week's collected equals the sum of its days, from the same service, because both are the same report call with a
 *   different window;
 * - a **balance** is not additive and is not "over" a period at all: `outstanding` is true as of the moment it is read, carries no window, and answers the
 *   same figure for a week as for one day. A composition that summed it would invent money;
 * - a period longer than the rule allows is **refused** by the validator rather than clamped, because a clamped window is a number that answers a
 *   different question than the one that was asked.
 *
 * A balance is as of now, and that is the whole of it: a historical balance - what was owed at the end of a past period - would be a **separate report over
 * the ledger**, not a mode of `outstanding`, and nothing here builds it.
 *
 * The seeded figures: an invoice of 115.00 with 15.00 paid on 3 February, and one of 230.00 with nothing paid on 5 February - so collected is 15.00, billed
 * 345.00 and the balance as of now is 330.00, none of them zero by accident.
 */
interface Overview {
  filters: { from: string; to: string };
  figures: Record<string, { value: unknown; source: string; window: { from: string; to: string } | null }>;
}

describe('the composed answer over a week and a month (T081-03)', () => {
  let ctx: SeededContext;
  let ownerToken: string;
  const overview = async (query: string) => (await request(app).get(`/api/v1/reports/overview?${query}`).set(bearer(ownerToken)).expect(200)).body.data as Overview;
  const money = (value: unknown) => Math.round(Number(value) * 100);

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    ownerToken = await loginAs(app);
    fixClock('2026-02-10');
    const owner = await loginAs(app);
    const patient = await newPatient({ branchId: ctx.branchId, registered: localInstant('2026-01-20') });
    const billing = billingWrites(app, owner);
    const first = await billing.issued(patient.id, [{ description: 'Filling', unit_price: 100 }], '2026-02-03');
    await billing.pay(first, '15.00', 'cash', '2026-02-03');
    await billing.issued(patient.id, [{ description: 'Crown', unit_price: 200 }], '2026-02-05');
  });
  afterAll(async () => {
    realClock();
    await disconnectDb();
  });

  it('a week of money is the sum of its days, from the same service', async () => {
    const week = await overview('from=2026-02-02&to=2026-02-08');
    const days: Overview[] = [];
    for (const day of ['02', '03', '04', '05', '06', '07', '08']) days.push(await overview(`from=2026-02-${day}&to=2026-02-${day}`));

    for (const key of ['totals.billed', 'totals.net_billed', 'totals.collected']) {
      const summed = days.reduce((total, day) => total + money(day.figures[key]?.value ?? 0), 0);
      // Stated once, in cents: the week is the days added up. A comparison of two object literals said the same thing in a form a reader had to decode.
      expect({ key, summed }).toEqual({ key, summed: money(week.figures[key].value) });
    }
    // And the figures really do carry the week's window, so a screen cannot label them with a day.
    expect(week.figures['totals.collected'].window).toEqual({ from: '2026-02-02', to: '2026-02-08' });
    expect(week.filters).toMatchObject({ from: '2026-02-02', to: '2026-02-08' });
  });

  it('a month is the same arithmetic over the month the reports accept', async () => {
    const month = await overview('from=2026-02-01&to=2026-02-28');
    const weeks = await Promise.all([
      overview('from=2026-02-01&to=2026-02-08'),
      overview('from=2026-02-09&to=2026-02-16'),
      overview('from=2026-02-17&to=2026-02-24'),
      overview('from=2026-02-25&to=2026-02-28'),
    ]);
    const summed = weeks.reduce((total, week) => total + money(week.figures['totals.collected']?.value ?? 0), 0);
    expect(money(month.figures['totals.collected'].value)).toBe(summed);
    expect(money(month.figures['totals.billed'].value)).toBe(34500);
  });

  it('does not sum a balance over a period: it is as of now and carries no window', async () => {
    // The case that would red if a longer period started summing the balance: the week would answer five times the day, and the figure would carry a
    // window it does not have.
    const week = await overview('from=2026-02-02&to=2026-02-08');
    const oneDay = await overview('from=2026-02-03&to=2026-02-03');

    expect(week.figures['totals.outstanding'].window).toBeNull();
    expect(money(week.figures['totals.outstanding'].value)).toBe(33000);
    expect(money(week.figures['totals.outstanding'].value)).toBe(money(oneDay.figures['totals.outstanding'].value));
    // The sum of the days is not the answer - which is the point of the case above being about money and this one about a balance.
    expect(money(week.figures['totals.outstanding'].value)).not.toBe(money(oneDay.figures['totals.outstanding'].value) * 7);
  });

  it('refuses a period longer than the rule allows rather than clamping it', async () => {
    // A clamped window answers a different question than the one that was asked, silently.
    const tooLong = await request(app).get('/api/v1/reports/overview?from=2024-01-01&to=2026-12-31').set(bearer(ownerToken)).expect(422);
    // The refusal names the field the caller has to change; the sentence is the catalogue's (`reports.range_too_long`), not a code the client branches on.
    expect(tooLong.body.error.map((entry: { field: string }) => entry.field)).toEqual(['to']);

    // And the same rule the reports use for grouping: a day-by-day window longer than the rule allows is refused, not silently regrouped.
    const tooLongByDay = await request(app).get('/api/v1/reports/overview?from=2026-01-01&to=2026-06-30&group_by=day').set(bearer(ownerToken)).expect(422);
    expect(tooLongByDay.body.error.map((entry: { field: string }) => entry.field)).toEqual(['group_by']);
  });
});
