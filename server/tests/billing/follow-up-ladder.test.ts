import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, type SeededContext } from '../setup/auth';
import { startAudit } from '../setup/audit';

/**
 * Owner decision 2026-12-29: a clinic prices each follow-up in its window separately - the policy card shows one price per
 * follow-up, keyed by the follow-up's number, and one control copies the first to all of them.
 *
 * This file holds the settings half: the ladder is written and read as the card sends it, and every shape that would make a price
 * ambiguous is refused rather than stored. The pricing half - a follow-up priced by its number, and what happens when its number
 * changes - is `tests/billing/follow-up-ladder-pricing.test.ts`, because it needs an arrival and an invoice to mean anything.
 */
describe('billing settings: the follow-up ladder', () => {
  let ctx: SeededContext;
  let token: string;

  const get = () => request(app).get('/api/v1/billing-settings').set(bearer(token));
  const put = (body: Record<string, unknown>) => request(app).put('/api/v1/billing-settings').set(bearer(token)).send(body);
  /** What is actually stored, read from the table rather than from any answer: a save that returns the ladder it was sent and writes nothing is the
   * failure this file exists for, and a body assertion cannot see it. */
  const stored = async () =>
    (await prisma.followUpFee.findMany({ where: { organization_id: ctx.organizationId }, orderBy: { sequence: 'asc' } }))
      .map((row) => ({ sequence: row.sequence, amount: row.amount.toFixed(2) }));

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin({ setup: false });
    token = await loginAs(app);
  });
  afterAll(disconnectDb);

  it('writes the ladder as the card sends it and reads it back in the same order', async () => {
    const saved = await put({ follow_up_fees: [{ sequence: 2, amount: 60 }, { sequence: 1, amount: 30 }] });
    expect(saved.status).toBe(200);
    // Sent out of order on purpose: the clinic's list is keyed by the number, so the answer is the ladder, not the request.
    expect(saved.body.data.follow_up_fees).toEqual([
      { sequence: 1, amount: '30.00' },
      { sequence: 2, amount: '60.00' },
    ]);
    expect((await get()).body.data.follow_up_fees).toEqual([
      { sequence: 1, amount: '30.00' },
      { sequence: 2, amount: '60.00' },
    ]);
    // And the rows themselves: the answer above is read back from the database now, and this is the assertion that says so.
    expect(await stored()).toEqual([
      { sequence: 1, amount: '30.00' },
      { sequence: 2, amount: '60.00' },
    ]);
  });

  it('keeps the rows the clinic typed, not the ones the migration wrote', async () => {
    // A second save replaces the ladder whole - a clinic that lowers its count must not keep a price for a follow-up it no longer
    // allows, and one that raises it must not keep the old default by accident.
    await put({ follow_up_fees: [{ sequence: 1, amount: 25 }] });
    expect((await get()).body.data.follow_up_fees).toEqual([{ sequence: 1, amount: '25.00' }]);
    expect(await prisma.followUpFee.count({ where: { organization_id: ctx.organizationId } })).toBe(1);
  });

  it('refuses a fractional price, a repeated number, a number outside 1-20 and a list longer than the allowance', async () => {
    const before = (await get()).body.data.follow_up_fees;
    const beforeStored = await stored();
    for (const rows of [
      [{ sequence: 1, amount: 30.5 }],
      [{ sequence: 1, amount: '0.07' }],
      [{ sequence: 1, amount: 30 }, { sequence: 1, amount: 60 }],
      [{ sequence: 0, amount: 30 }],
      [{ sequence: 21, amount: 30 }],
      Array.from({ length: 21 }, (_, i) => ({ sequence: i + 1, amount: 10 })),
    ]) {
      const res = await put({ follow_up_fees: rows });
      expect(res.status).toBe(422);
    }
    // And nothing above was stored: a refused save leaves the ladder exactly as it was, in the answer and in the table.
    expect((await get()).body.data.follow_up_fees).toEqual(before);
    expect(await stored()).toEqual(beforeStored);
  });

  it('clears the ladder with an empty list, which is a decision and not a missing answer', async () => {
    const res = await put({ follow_up_fees: [] });
    expect(res.status).toBe(200);
    expect(res.body.data.follow_up_fees).toEqual([]);
    // The table, not only the answer: this case failed as a 200 whose body still carried the row it had just been asked to delete.
    expect(await stored()).toEqual([]);
    expect(await prisma.followUpFee.count({ where: { organization_id: ctx.organizationId } })).toBe(0);
  });
});
