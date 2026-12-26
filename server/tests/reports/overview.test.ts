import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles, loginAs, seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { OVERVIEW_FIGURES, valueAt } from '../../src/modules/report/report.composition';
import { fixClock, realClock } from './fixtures';

/**
 * 079 WP-13 T081-01 (COMM-10): one answer composed of the reports, every figure carrying the report that owns it, its window and its level.
 *
 * What is proven: every declared figure is present in the answer of the report that owns it, so a report that renames or moves one fails here instead of
 * leaving the screen on a stale number; the composition returns the report's own value rather than a second arithmetic; a scope that may not read a
 * report finds its figures **absent** from the answer, not null and not zero; and the level on a figure matches the branch that was asked for.
 */
interface Overview {
  generated_at: string;
  scope: string;
  currency: string;
  filters: { from: string; to: string; branch_id: string | null };
  figures: Record<string, { value: unknown; source: string; level: string; branch_id: string | null; window: { from: string; to: string } | null }>;
}

describe('the composed overview (GET /reports/overview)', () => {
  let ctx: SeededContext;
  let ownerToken: string;
  let doctorToken: string;
  const get = (token: string, query = '') => request(app).get(`/api/v1/reports/overview${query ? `?${query}` : ''}`).set(bearer(token));

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    ownerToken = await loginAs(app);
    const doctor = await createUserWithRoles(app, ctx, ['doctor']);
    doctorToken = await doctor.token;
    // A fixed clock: the default period is the month so far in the clinic's zone, and every report in the composition reads the same one.
    fixClock('2026-02-10');
  });
  afterAll(async () => {
    realClock();
    await disconnectDb();
  });

  it('carries a figure only where its own report carries it, and takes the value from there', async () => {
    const overview = (await get(ownerToken, 'from=2026-02-01&to=2026-02-10').expect(200)).body.data as Overview;
    expect(overview.figures['totals.collected']).toBeDefined();

    // The report that owns it, asked directly, answers the same number: the composition is not a second arithmetic.
    const revenue = (await request(app).get('/api/v1/reports/revenue?from=2026-02-01&to=2026-02-10').set(bearer(ownerToken)).expect(200)).body.data;
    expect(overview.figures['totals.collected'].value).toBe(valueAt(revenue, 'totals.collected'));
    expect(overview.figures['totals.collected'].source).toBe('revenue');
    expect(overview.figures['totals.collected'].window).toEqual({ from: '2026-02-01', to: '2026-02-10' });
  });

  it('has every declared figure present in the answer of the report that owns it', async () => {
    // This is the case that keeps the declaration honest: a report that renames or moves a figure reds here rather than on a screen nobody re-read.
    const answers = new Map<string, unknown>();
    for (const route of ['revenue', 'outstanding', 'appointments', 'patients']) {
      const response = await request(app).get(`/api/v1/reports/${route}?from=2026-02-01&to=2026-02-10`).set(bearer(ownerToken)).expect(200);
      answers.set(route, response.body.data);
    }
    const missing = OVERVIEW_FIGURES.filter((figure) => valueAt(answers.get(figure.source), figure.path) === undefined)
      .map((figure) => `${figure.source}.${figure.path}`);
    expect(missing).toEqual([]);
  });

  it('labels the window it resolved itself, and every report it called agrees with that window', async () => {
    // No range in the query: the composition resolves the default once and hands it to every report, rather than reading one report's echo back as the
    // label for all of them. If a report ever answered over a different range than it was asked, this is the case that says so.
    const overview = (await get(ownerToken)).body.data as Overview;
    expect(overview.filters.from).toBe('2026-02-01');
    expect(overview.filters.to).toBe('2026-02-10');
    for (const figure of Object.values(overview.figures)) {
      // A balance is true as of now, not over a range: its figure carries no window rather than borrowing one.
      if (figure.source === 'outstanding') expect(figure.window).toBeNull();
      else expect(figure.window).toEqual({ from: overview.filters.from, to: overview.filters.to });
    }

    // The period reports, asked directly, echo the window the composition handed them.
    for (const route of ['revenue', 'appointments', 'patients']) {
      const data = (await request(app).get(`/api/v1/reports/${route}`).set(bearer(ownerToken)).expect(200)).body.data as { filters: { from: string; to: string } };
      expect({ route, from: data.filters.from, to: data.filters.to }).toEqual({ route, from: overview.filters.from, to: overview.filters.to });
    }
  });

  it('says what each figure counts in, so a formatter never has to guess from its name', async () => {
    // `registrations` contains "ratio", and a formatter that decided by substring drew 18 registrations as 1800% on a real screen (#893). The kind is
    // declared in the composition, so a figure added without one does not compile - and this case proves the answer carries it.
    const overview = (await get(ownerToken, 'from=2026-02-01&to=2026-02-10')).body.data as Overview;
    const kinds = Object.values(overview.figures).map((figure) => (figure as { kind?: string }).kind);
    expect(kinds.length).toBeGreaterThan(0);
    expect(kinds.every((kind) => kind === 'money' || kind === 'count' || kind === 'rate')).toBe(true);
    // The declaration carries all three, so this cannot pass on a tree where everything defaulted to one. Checked on the declaration rather than the answer:
    // a rate whose report answered null is absent from this answer (nothing is settled in this fixture), and asserting it here would test the fixture.
    expect(new Set(OVERVIEW_FIGURES.map((figure) => figure.kind))).toEqual(new Set(['money', 'count', 'rate']));
    // The two the render got wrong, named on the declaration: registrations is a count (its name contains "ratio"), the collection ratio is a rate.
    const kindOf = (path: string) => OVERVIEW_FIGURES.find((figure) => figure.path === path)?.kind;
    expect(kindOf('registrations')).toBe('count');
    expect(kindOf('totals.collection_ratio')).toBe('rate');
    // And every figure on the answer carries the kind its declaration gives it - the assertion that catches a wrong declaration on a figure nobody named,
    // which is the only failure this can still have.
    const mismatched = Object.entries(overview.figures)
      .filter(([path, figure]) => (figure as { kind?: string }).kind !== kindOf(path))
      .map(([path, figure]) => `${path}: declared ${kindOf(path)}, answered ${(figure as { kind?: string }).kind}`);
    expect(mismatched).toEqual([]);
  });

  it('leaves a figure the scope may not read out of the answer rather than null or zero', async () => {
    const overview = (await get(doctorToken, 'from=2026-02-01&to=2026-02-10').expect(200)).body.data as Overview;
    expect(overview.scope).toBe('summary');
    // The doctor's scope does not include outstanding at all, so none of its figures are on the answer.
    expect(Object.keys(overview.figures).filter((key) => overview.figures[key].source === 'outstanding')).toEqual([]);
    expect('totals.outstanding' in overview.figures).toBe(false);
    // And the figures the scope does allow are there.
    expect(overview.figures['seen']).toBeDefined();
  });

  it('puts the level and the branch on every figure it returns', async () => {
    const overview = (await get(ownerToken, `from=2026-02-01&to=2026-02-10&branch_id=${ctx.branchId}`).expect(200)).body.data as Overview;
    const figures = Object.values(overview.figures);
    expect(figures.length).toBeGreaterThan(0);
    expect(figures.every((figure) => figure.level === 'branch' && figure.branch_id === ctx.branchId)).toBe(true);
  });

  it('refuses a branch that is not the caller\'s own clinic', async () => {
    const foreign = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other', email: 'ov@example.com', phone: '+966500001111' } });
    const branch = await prisma.branch.create({ data: { organization_id: foreign.id, name: 'Other', code: 'MAIN', is_main: true } });
    await get(ownerToken, `branch_id=${branch.id}`).expect(404);
  });
});
