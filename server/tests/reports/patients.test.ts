import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { seedCycleContext, type CycleContext } from '../cycle/fixtures';
import { fixClock, insertAppointments, insertEncounters, localInstant, newPatient, realClock, type EncounterRow, type PatientOptions } from './fixtures';

interface Patients {
  generated_at: string;
  scope: string;
  filters: { from: string; to: string; group_by: string; branch_id: string | null; provider_id: string | null };
  comparison: { from: string; to: string } | null;
  seen: number;
  new: number;
  returning: number;
  registrations: number;
  converted: number | null;
  previous: { seen: number; new: number; returning: number; registrations: number } | null;
  trend: { period: string; from: string; to: string; seen: number; new: number; returning: number }[];
  acquisition: { source: string; count: number; share: number | null; converted: number }[] | null;
}

/**
 * 025 US5 (FR-023–FR-024; MVP v1.20 §15 rule 10, definitions *Patient seen*, *New patient*, *Registration*; §21
 * Reporting #10): September 2026 (today 8 October on the reports' clock), compared with August.
 *
 * Visits (completed unless said): P1 10 Aug, 3 + 4 + 17 Sep; P2 (registered last year) 10 + 24 Sep; P3 5 Sep at North
 * (the other doctor), 15 Sep; P4 a cancelled visit on 12 Sep and a visit on 2 Oct; P5 a visit still open on 20 Sep; P6
 * 1 Jul, 25 Sep at North; P7 20 Aug. Seen in September: P1, P2, P3, P6 — new P2 and P3 (their first visit ever is in
 * September), returning P1 and P6. Registrations in September (local days): three from social media (one at 00:30 on
 * the 1st, one made inactive), two referrals (one at North), two not recorded, one walk-in at 23:30 on the 30th; two of
 * them have had a visit since. August: an advertising registration at 23:30 on the 31st and an *other* one.
 */
describe('GET /reports/patients', () => {
  let ctx: CycleContext;
  let northId: string;
  const SEPTEMBER = 'from=2026-09-01&to=2026-09-30';
  const get = (token: string, query: string) => request(app).get(`/api/v1/reports/patients?${query}`).set(bearer(token));
  const read = async (query: string, token = ctx.ownerToken) => {
    const res = await get(token, query);
    expect(res.status).toBe(200);
    return res.body.data as Patients;
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    fixClock('2026-10-08', '10:00');
    northId = (await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'North', code: 'NRT' } })).id;
    // The fixture's two patients registered long ago.
    await prisma.patient.updateMany({ where: { branch_id: ctx.branchId }, data: { registration_date: localInstant('2024-06-01', '09:00') } });
    const D = ctx.doctor.id;
    const O = ctx.otherDoctor.id;
    const patient = async (options: Partial<PatientOptions> = {}) => (await newPatient({ branchId: ctx.branchId, ...options })).id;

    const [p1, p2, p3, p4, p5, p6, p7] = [
      await patient(), await patient({ registered: localInstant('2025-05-01', '09:00') }), await patient(), await patient(), await patient(), await patient(), await patient(),
    ];
    const visit = (patientId: string, date: string, providerId = D, branchId = ctx.branchId, status: EncounterRow['status'] = 'completed'): EncounterRow =>
      ({ patientId, date, providerId, branchId, status });
    await insertEncounters(ctx.userId, [
      visit(p1, '2026-08-10'), visit(p1, '2026-09-03'), visit(p1, '2026-09-04', O), visit(p1, '2026-09-17'),
      visit(p2, '2026-09-10'), visit(p2, '2026-09-24', O),
      visit(p3, '2026-09-05', O, northId), visit(p3, '2026-09-15'),
      visit(p4, '2026-09-12', D, ctx.branchId, 'cancelled'), visit(p4, '2026-10-02'),
      visit(p5, '2026-09-20', D, ctx.branchId, 'in_progress'),
      visit(p6, '2026-07-01'), visit(p6, '2026-09-25', O, northId),
      visit(p7, '2026-08-20'),
    ]);

    // Registrations of September (by the organisation's local day) and around it.
    const registered = (day: string, time: string, referralSource: PatientOptions['referralSource'], extra: Partial<PatientOptions> = {}) =>
      patient({ registered: localInstant(day, time), referralSource, ...extra });
    const r1 = await registered('2026-09-01', '00:30', 'social_media');
    await registered('2026-09-12', '10:00', 'social_media', { status: 'inactive' });
    const r3 = await registered('2026-09-20', '11:00', 'social_media');
    const r4 = await registered('2026-09-05', '12:00', 'referral', { branchId: northId });
    await registered('2026-09-18', '09:00', 'referral');
    const r6 = await registered('2026-09-02', '09:00', null);
    await registered('2026-09-29', '09:00', null);
    await registered('2026-09-30', '23:30', 'walk_in');
    await registered('2026-08-31', '23:30', 'advertising');
    await registered('2026-08-15', '09:00', 'other');
    await registered('2026-10-01', '00:30', 'walk_in');
    // Converted: a visit since (after the period counts); a cancelled visit does not.
    await insertEncounters(ctx.userId, [visit(r1, '2026-10-02'), visit(r4, '2026-10-03', O, northId), visit(r6, '2026-10-01', D, ctx.branchId, 'cancelled')]);
    // The doctor's registration of the period: booked with them in September.
    await insertAppointments(ctx.userId, [{ date: '2026-09-21', status: 'scheduled', providerId: D, patientId: r3, branchId: ctx.branchId }]);
  });
  afterAll(async () => {
    realClock();
    await disconnectDb();
  });

  it('counts the patients seen, new to the clinic and returning (scenarios 1–2)', async () => {
    const data = await read(SEPTEMBER);
    expect(data).toMatchObject({ scope: 'all', filters: { from: '2026-09-01', to: '2026-09-30', group_by: 'day', branch_id: null, provider_id: null } });
    // A cancelled or still open visit is no visit; a patient registered last year first seen now is new.
    expect(data).toMatchObject({ seen: 4, new: 2, returning: 2 });
  });

  it('compares with August', async () => {
    const data = await read(SEPTEMBER);
    expect(data.comparison).toEqual({ from: '2026-08-01', to: '2026-08-31' });
    expect(data.previous).toEqual({ seen: 2, new: 2, returning: 0, registrations: 2 });
  });

  it('counts the registrations by local day, with how many have had a first visit', async () => {
    const data = await read(SEPTEMBER);
    // 00:30 on the 1st and 23:30 on the 30th are September's; 23:30 on 31 August and 00:30 on 1 October are not; an
    // inactive patient still registered.
    expect(data.registrations).toBe(8);
    expect(data.converted).toBe(2);
  });

  it('splits the registrations by referral source — the six and not recorded, zeros included (scenario 3)', async () => {
    const data = await read(SEPTEMBER);
    expect(data.acquisition).toEqual([
      { source: 'walk_in', count: 1, share: 0.125, converted: 0 },
      { source: 'social_media', count: 3, share: 0.375, converted: 1 },
      { source: 'referral', count: 2, share: 0.25, converted: 1 },
      { source: 'insurance', count: 0, share: 0, converted: 0 },
      { source: 'advertising', count: 0, share: 0, converted: 0 },
      { source: 'other', count: 0, share: 0, converted: 0 },
      { source: 'not_recorded', count: 2, share: 0.25, converted: 0 },
    ]);
  });

  it('trends the distinct patients of each bucket while the totals count each patient once (scenario 4)', async () => {
    const weeks = await read(`${SEPTEMBER}&group_by=week`);
    // Owner decision 2026-12-22: the weeks are the clinic's weeks — Saturday first by default. The arithmetic, from the
    // fixture's September visits (P1 on 3, 4 and 17; P2 on 10 and 24; P3 on 5 and 15; P6 on 25 — P4's 12 Sep is cancelled
    // and P5's 20 Sep still open, so neither is a visit): Saturday weeks hold 29 Aug–4 Sep {P1}, 5–11 Sep {P3, P2},
    // 12–18 Sep {P3, P1}, 19–25 Sep {P2, P6}, 26–30 Sep {}. Every visit is in exactly one bucket. Against Sunday weeks the
    // one visit that crosses is P3's Saturday 5 September, which is why week one is {P1} with no new patient instead of
    // {P1, P3} with one: it moves to the next bucket, and the month's totals stay 4 seen / 2 new / 2 returning (asserted
    // just below), because no visit is lost or counted twice under either grid.
    expect(weeks.trend).toEqual([
      { period: '2026-08-29', from: '2026-09-01', to: '2026-09-04', seen: 1, new: 0, returning: 1 },
      { period: '2026-09-05', from: '2026-09-05', to: '2026-09-11', seen: 2, new: 2, returning: 0 },
      { period: '2026-09-12', from: '2026-09-12', to: '2026-09-18', seen: 2, new: 0, returning: 2 },
      { period: '2026-09-19', from: '2026-09-19', to: '2026-09-25', seen: 2, new: 0, returning: 2 },
      { period: '2026-09-26', from: '2026-09-26', to: '2026-09-30', seen: 0, new: 0, returning: 0 },
    ]);
    expect(weeks).toMatchObject({ seen: 4, new: 2, returning: 2 });
    const days = await read(SEPTEMBER);
    expect(days.trend).toHaveLength(30);
    expect(days.trend.find((r) => r.period === '2026-09-05')).toEqual({ period: '2026-09-05', from: '2026-09-05', to: '2026-09-05', seen: 1, new: 1, returning: 0 });
    expect((await read(`${SEPTEMBER}&group_by=month`)).trend).toEqual([{ period: '2026-09-01', from: '2026-09-01', to: '2026-09-30', seen: 4, new: 2, returning: 2 }]);
  });

  it('narrows to a branch; new is still decided across the organisation (§21 Reporting #10)', async () => {
    const main = await read(`${SEPTEMBER}&branch_id=${ctx.branchId}`);
    expect(main.filters.branch_id).toBe(ctx.branchId);
    // P3's first visit was at North on 5 September: at the main branch they are new too.
    expect(main).toMatchObject({ seen: 3, new: 2, returning: 1, registrations: 7 });
    const north = await read(`${SEPTEMBER}&branch_id=${northId}`);
    expect(north).toMatchObject({ seen: 2, new: 1, returning: 1, registrations: 1, converted: 1 });
  });

  it('gives the doctor their own patients — no acquisition — and refuses the acquisition table (rule 3)', async () => {
    const own = await read(SEPTEMBER, ctx.doctor.token);
    expect(own.scope).toBe('summary');
    expect(own.filters.provider_id).toBe(ctx.doctor.id);
    // Seen with the doctor: P1, P2, P3 (P3's first visit was another doctor's, in September: new).
    expect(own).toMatchObject({ seen: 3, new: 2, returning: 1, converted: null, acquisition: null });
    // The registrations among the doctor's patients of the period.
    expect(own.registrations).toBe(1);
    expect((await get(ctx.doctor.token, `${SEPTEMBER}&part=acquisition`)).status).toBe(403);
  });

  it('refuses the accountant, the front desk and anonymous callers', async () => {
    expect((await get(ctx.accountant.token, SEPTEMBER)).status).toBe(403);
    expect((await get(ctx.receptionist.token, SEPTEMBER)).status).toBe(403);
    expect((await request(app).get(`/api/v1/reports/patients?${SEPTEMBER}`)).status).toBe(401);
  });

  it('answers an empty period with zeros and no share (§21 Reporting #1)', async () => {
    const empty = await read('from=2027-03-01&to=2027-03-31');
    expect(empty).toMatchObject({ seen: 0, new: 0, returning: 0, registrations: 0, converted: 0 });
    expect(empty.acquisition?.every((row) => row.count === 0 && row.share === null)).toBe(true);
  });

  it('ignores a provider filter (not a parameter of this report); refuses a bad grouping and a repeated date (422)', async () => {
    expect((await get(ctx.ownerToken, 'from=2026-01-01&to=2026-09-30&group_by=day')).status).toBe(422);
    expect((await get(ctx.ownerToken, `${SEPTEMBER}&from=2026-01-01`)).status).toBe(422);
    const ignored = await read(`${SEPTEMBER}&provider_id=${ctx.doctor.id}`);
    expect(ignored.filters.provider_id).toBeNull();
    expect(ignored.seen).toBe(4);
  });
});
