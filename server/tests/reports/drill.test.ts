import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles, loginAs, seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { FIGURE_DRILLS, type DrillAnswer } from '../../src/modules/report/report.drill';
import { OVERVIEW_FIGURES, valueAt } from '../../src/modules/report/report.composition';
import { billingWrites, fixClock, insertAppointments, localInstant, newPatient, realClock } from './fixtures';
import { currencyChanged } from '../../src/shared/currency-context';

/**
 * 079 WP-13 T081-02 (COMM-10): the three depths - a figure to its breakdown to its rows, all projected from the one answer the figure came from.
 *
 * What is proven: every declared depth is present in the answer of the report that owns the figure, so a report that renames a field reds here rather than
 * leaving a screen drilling into nothing; the drill's window, level and branch are the ones the figure was asked for; a depth the report did not give this
 * person is **absent** rather than an empty set; the rows behind a rate add up to the count that rate divides by; and a figure the report carries as one
 * number is refused by name instead of answered with nothing.
 *
 * The period is February 2026 on the reports' clock (today 10 February): four appointments in it - two completed, one cancelled, one no-show - two
 * patients registered in it, one invoice of 115.00 with 15.00 paid, so the outstanding balance is 100.00 and no figure in this file is zero by accident.
 */
// The answer's own type, not a re-declaration of it: narrowing `breakdown`/`rows` here dropped the `label` on every row and made the interface
// incompatible with the one it claimed to extend, which the suite never saw because jest transpiles tests too.
type DrillBody = DrillAnswer;

describe('the three depths (GET /reports/overview/drill)', () => {
  let ctx: SeededContext;
  let ownerToken: string;
  let doctorToken: string;
  let patientId: string;
  const PERIOD = 'from=2026-02-01&to=2026-02-10';
  const drill = (token: string, figure: string, extra = '') =>
    request(app).get(`/api/v1/reports/overview/drill?figure=${encodeURIComponent(figure)}&${PERIOD}${extra}`).set(bearer(token));

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    ownerToken = await loginAs(app);
    const doctor = await createUserWithRoles(app, ctx, ['doctor']);
    doctorToken = await doctor.token;
    fixClock('2026-02-10');

    const owner = await loginAs(app);
    const registered = await newPatient({ branchId: ctx.branchId, registered: localInstant('2026-02-03'), referralSource: 'walk_in' });
    await newPatient({ branchId: ctx.branchId, registered: localInstant('2026-02-04'), referralSource: 'social_media' });
    patientId = registered.id;
    const providerId = (await createUserWithRoles(app, ctx, ['doctor'])).userId;
    await insertAppointments(providerId, [
      { branchId: ctx.branchId, patientId, providerId, date: '2026-02-03', status: 'completed' },
      { branchId: ctx.branchId, patientId, providerId, date: '2026-02-04', status: 'completed' },
      { branchId: ctx.branchId, patientId, providerId, date: '2026-02-05', status: 'cancelled' },
      { branchId: ctx.branchId, patientId, providerId, date: '2026-02-06', status: 'no_show' },
    ]);
    const billing = billingWrites(app, owner);
    const invoice = await billing.issued(patientId, [{ description: 'Filling', unit_price: 100 }], '2026-02-05');
    await billing.pay(invoice, '15.00', 'cash', '2026-02-05');
  });
  afterAll(async () => {
    realClock();
    await disconnectDb();
  });

  it('declares only depths the report that owns the figure actually carries', async () => {
    // The case that keeps the declaration honest: every path a drill reads is read out of the report's own answer, so a renamed field reds here.
    const answers = new Map<string, unknown>();
    for (const route of ['revenue', 'outstanding', 'appointments', 'patients']) {
      answers.set(route, (await request(app).get(`/api/v1/reports/${route}?${PERIOD}`).set(bearer(ownerToken)).expect(200)).body.data);
    }
    const missing: string[] = [];
    for (const [key, declaration] of Object.entries(FIGURE_DRILLS)) {
      const figure = OVERVIEW_FIGURES.find((entry) => entry.path === key);
      if (!figure) { missing.push(`${key}: not a figure of the overview`); continue; }
      const answer = answers.get(figure.source);
      if (valueAt(answer, figure.path) === undefined) missing.push(`${figure.source}.${figure.path}`);
      for (const source of [...declaration.breakdown, ...(declaration.rows ?? [])]) {
        if (valueAt(answer, source.path) === undefined) missing.push(`${figure.source}.${source.path}`);
      }
      if (declaration.denominator && valueAt(answer, declaration.denominator.path) === undefined) missing.push(`${figure.source}.${declaration.denominator.path}`);
    }
    expect(missing).toEqual([]);
    // And every figure of the overview is either drilled or refused by name - none is silently missing.
    const undeclared = OVERVIEW_FIGURES.filter((figure) => !FIGURE_DRILLS[figure.path]).map((figure) => figure.path);
    expect(undeclared).toEqual([]);
  });

  it('carries the same kind the overview declares, so the two levels format alike', async () => {
    const body = (await drill(ownerToken, 'registrations').expect(200)).body.data as DrillBody;
    const overview = (await request(app).get(`/api/v1/reports/overview?${PERIOD}`).set(bearer(ownerToken)).expect(200)).body.data;
    expect(body.figure.kind).toBe('count');
    expect(body.figure.kind).toBe(overview.figures.registrations.kind);
  });

  it('answers a figure over the same window and level as the figure itself, and takes its value from the report', async () => {
    const body = (await drill(ownerToken, 'totals.collected', `&branch_id=${ctx.branchId}`).expect(200)).body.data as DrillBody;

    expect(body.figure.key).toBe('totals.collected');
    expect(body.figure.source).toBe('revenue');
    expect(body.figure.level).toBe('branch');
    expect(body.figure.branch_id).toBe(ctx.branchId);
    expect(body.figure.window).toEqual({ from: '2026-02-01', to: '2026-02-10' });
    expect(body.filters).toMatchObject({ from: '2026-02-01', to: '2026-02-10', branch_id: ctx.branchId });

    // The same figure, from the report that owns it: the drill is a projection, not a second arithmetic.
    const revenue = (await request(app).get(`/api/v1/reports/revenue?${PERIOD}&branch_id=${ctx.branchId}`).set(bearer(ownerToken)).expect(200)).body.data;
    expect(body.figure.value).toBe(valueAt(revenue, 'totals.collected'));
    // And the breakdown is the report's own rows, bucket by bucket.
    const revenueRows = valueAt(revenue, 'rows') as { period: string }[];
    expect(body.breakdown?.rows.map((row) => row.key)).toEqual(revenueRows.map((row) => row.period));
  });

  it('leaves a depth the report did not give this scope absent, not empty', async () => {
    // The doctor's own scope gets no acquisition split from the patients report at all - it is null there - so the drill has no breakdown key rather
    // than an empty array a screen would draw as "no registrations came from anywhere".
    const summary = (await drill(doctorToken, 'registrations').expect(200)).body.data as DrillBody;
    expect(summary.scope).toBe('summary');
    expect(summary.figure.value).toBeDefined();
    expect('breakdown' in summary).toBe(false);

    // The same figure for the owner, who may read the split: it is there, with the two sources this period registered through.
    const owner = (await drill(ownerToken, 'registrations').expect(200)).body.data as DrillBody;
    // The report lists every acquisition source and counts the ones nobody came through as zero, so the sources with a registration are what this says.
    const registered = owner.breakdown?.rows.filter((row) => Number(row.value) > 0).map((row) => row.key).sort();
    expect(registered).toEqual(['social_media', 'walk_in']);
    expect(owner.breakdown?.total).toBe(2);
  });

  it('adds the rows behind a rate up to the count that rate divides by', async () => {
    const body = (await drill(ownerToken, 'no_show_rate').expect(200)).body.data as DrillBody;
    const appointments = (await request(app).get(`/api/v1/reports/appointments?${PERIOD}`).set(bearer(ownerToken)).expect(200)).body.data;

    // The denominator is the settled count, read from the same answer the rate came from - and added up from the rows behind the figure, so the two
    // numbers come from one answer and a drill whose rows do not add up to its denominator says so.
    expect(body.denominator).toEqual({ path: 'settled', value: appointments.settled, from_rows: appointments.settled });
    expect(body.denominator?.value).toBe(4);
    const settled = (body.rows?.rows ?? []).filter((row) => ['completed', 'cancelled', 'no_show'].includes(row.key));
    expect(settled.reduce((sum, row) => sum + Number(row.value), 0)).toBe(4);
    // And every status in the period is on that breakdown, so the rows behind the figure are the whole population it divides.
    expect(body.rows?.total).toBe(appointments.total);
    expect(body.rows?.total).toBe(4);
  });

  it('ages the outstanding balance into buckets that add up to the figure above them', async () => {
    const body = (await drill(ownerToken, 'totals.outstanding').expect(200)).body.data as DrillBody;
    expect(body.figure.value).toBe('100.00');
    expect(body.breakdown?.total).toBe('100.00');
    // The patients behind the balance, with what each owes.
    expect(body.rows?.rows).toEqual([{ key: expect.any(String), label: null, value: '100.00' }]);
    expect(body.rows?.truncated).toBe(false);
  });

  it('adds money up in the clinic currency minor units, not in a literal two digits', async () => {
    // A three-digit currency is where a `toFixed(2)` total shows itself: the drill's breakdown total would lose the third digit and the answer would not
    // say so. This is the same defect the credit note had (#886), one layer over - so the case moves the clinic to KWD and reads the total back.
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { currency: 'KWD' } });
    await currencyChanged(ctx.organizationId, 'KWD');
    try {
      const body = (await drill(ownerToken, 'totals.outstanding').expect(200)).body.data as DrillBody;
      expect(body.figure.value).toBe('100.000');
      expect(body.breakdown?.total).toBe('100.000');
      // And the age bucket the balance sits in carries the same digits, so the two levels of the answer agree.
      expect(body.breakdown?.rows.find((row) => row.value === '100.000')).toBeDefined();
    } finally {
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { currency: 'SAR' } });
      await currencyChanged(ctx.organizationId, 'SAR');
    }
  });

  it('refuses a figure the report carries as one number by name, rather than answering an empty set', async () => {
    const refused = await drill(ownerToken, 'insurers_owe').expect(422);
    expect(refused.body.error[0]).toMatchObject({ field: 'figure', code: 'figure_has_no_depth' });
    expect(refused.body.data).toBeUndefined();
  });

  it('refuses a figure the scope may not read, exactly as the report behind it does', async () => {
    // The doctor's scope does not include the outstanding report, and the refusal comes from the report's own `assertAllowed` - the drill holds no
    // allow-list of its own, so a rule added there cannot be missing here.
    await drill(doctorToken, 'totals.outstanding').expect(403);
    await request(app).get(`/api/v1/reports/outstanding?${PERIOD}`).set(bearer(doctorToken)).expect(403);
  });

  it('refuses a figure the report answered nothing for, rather than answering null', async () => {
    // January has no settled appointment, so the appointments report answers no_show_rate as null and the composition leaves the figure off the answer
    // entirely. A drill that answered null instead would put a zero on a screen where the overview had nothing, so it refuses by name.
    const overview = (await request(app).get('/api/v1/reports/overview?from=2026-01-01&to=2026-01-31').set(bearer(ownerToken)).expect(200)).body.data;
    expect('no_show_rate' in overview.figures).toBe(false);

    const refused = await request(app).get('/api/v1/reports/overview/drill?figure=no_show_rate&from=2026-01-01&to=2026-01-31').set(bearer(ownerToken)).expect(404);
    expect(refused.body.error[0]).toMatchObject({ field: 'figure', code: 'figure_not_on_answer' });
  });

  it('refuses a figure the overview does not have, and one that is not named at all', async () => {
    await drill(ownerToken, 'totals.not_a_figure').expect(422);
    await request(app).get(`/api/v1/reports/overview/drill?${PERIOD}`).set(bearer(ownerToken)).expect(422);
  });
});
