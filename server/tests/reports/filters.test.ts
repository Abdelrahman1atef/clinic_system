import bcrypt from 'bcryptjs';
import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, seedOrgBranchAdmin, loginAs, type SeededContext } from '../setup/auth';
import { msg } from '../setup/i18n';
import { reportClock } from '../../src/modules/report/report.constants';
import { fixClock, realClock } from './fixtures';

interface FieldError {
  field: string;
  message: string;
}

/**
 * 025 (FR-029, FR-030; MVP v1.20 §15 rules 4, 12, 13; §21 Reporting #12): the period filters every report shares, on
 * `GET /reports/revenue` — the default period is the 1st of the month to today in the organisation's time zone; a start
 * after the end, a period over 366 days and day grouping over 92 days are refused naming the field; malformed values are
 * 422; a branch or provider of another organisation is not found.
 */
describe('report filters (GET /reports/revenue)', () => {
  let ctx: SeededContext;
  let token: string;
  let foreignBranchId: string;
  let foreignUserId: string;

  const get = (query: string) => request(app).get(`/api/v1/reports/revenue?${query}`).set(bearer(token));
  const fieldErrors = (res: request.Response) => res.body.error as FieldError[];

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    const foreign = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Elsewhere', email: 'else@test.clinic', phone: '+966500000888' } });
    foreignBranchId = (await prisma.branch.create({ data: { organization_id: foreign.id, name: 'Far', code: 'FAR' } })).id;
    foreignUserId = (
      await prisma.user.create({
        data: {
          organization_id: foreign.id, branch_id: foreignBranchId, email: 'far-doctor@test.clinic', password_hash: await bcrypt.hash('Password123', 4),
          first_name: 'Far', last_name: 'Doctor', is_provider: true,
        },
      })
    ).id;
  });
  afterAll(async () => {
    realClock();
    await disconnectDb();
  });

  it('defaults to the 1st of the month → today in the organisation\'s time zone, grouped by day, compared with the same days before', async () => {
    fixClock('2026-10-08', '10:00');
    const res = await get('');
    expect(res.status).toBe(200);
    expect(res.body.data.filters).toEqual({ from: '2026-10-01', to: '2026-10-08', group_by: 'day', branch_id: null, provider_id: null });
    expect(res.body.data.comparison).toEqual({ from: '2026-09-01', to: '2026-09-08' });
    expect(res.body.data.rows).toHaveLength(8);
  });

  it('takes today from the organisation\'s time zone, not UTC (FR-030)', async () => {
    // 22:30 UTC on 31 October is 01:30 on 1 November in Riyadh.
    reportClock.now = () => new Date('2026-10-31T22:30:00.000Z');
    const res = await get('');
    expect(res.body.data.filters).toMatchObject({ from: '2026-11-01', to: '2026-11-01' });
    fixClock('2026-10-08', '10:00');
  });

  it('refuses a start after the end (422, field to)', async () => {
    const res = await get('from=2026-10-09&to=2026-10-08');
    expect(res.status).toBe(422);
    expect(fieldErrors(res)).toEqual([{ field: 'to', message: msg('reports.invalid_range') }]);
  });

  it('accepts 366 days and refuses 367 (422, field to)', async () => {
    expect((await get('from=2025-01-01&to=2026-01-01')).status).toBe(200);
    const res = await get('from=2025-01-01&to=2026-01-02');
    expect(res.status).toBe(422);
    expect(fieldErrors(res)).toEqual([{ field: 'to', message: msg('reports.range_too_long') }]);
  });

  it('groups by day up to 92 days and refuses day grouping beyond (422, field group_by — §21 Reporting #12)', async () => {
    expect((await get('from=2026-01-01&to=2026-04-02&group_by=day')).status).toBe(200);
    const res = await get('from=2026-01-01&to=2026-04-03&group_by=day');
    expect(res.status).toBe(422);
    expect(fieldErrors(res)).toEqual([{ field: 'group_by', message: msg('reports.day_grouping_too_long') }]);
    // The same period by week is fine.
    expect((await get('from=2026-01-01&to=2026-04-03&group_by=week')).status).toBe(200);
  });

  it('refuses malformed values (422 with the field named)', async () => {
    for (const [query, field] of [
      ['from=nope', 'from'],
      ['from=2026-13-01', 'from'],
      ['to=2026-02-30', 'to'],
      ['group_by=year', 'group_by'],
      ['branch_id=nope', 'branch_id'],
      ['provider_id=nope', 'provider_id'],
      ['fresh=maybe', 'fresh'],
    ]) {
      const res = await get(query);
      expect({ query, status: res.status }).toEqual({ query, status: 422 });
      expect(fieldErrors(res).map((e) => e.field)).toContain(field);
    }
  });

  it('answers 404 for a branch or a provider of another organisation; serves the organisation\'s own', async () => {
    const branch = await get(`branch_id=${foreignBranchId}`);
    expect(branch.status).toBe(404);
    expect(branch.body.message).toBe(msg('errors.branch_not_found'));
    const provider = await get(`provider_id=${foreignUserId}`);
    expect(provider.status).toBe(404);
    expect(provider.body.message).toBe(msg('errors.not_found'));
    expect((await get(`branch_id=${ctx.branchId}&provider_id=${ctx.userId}`)).status).toBe(200);
  });
});
