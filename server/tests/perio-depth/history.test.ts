import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { saveTooth, seedPerioContext, startExam, type PerioContext } from '../perio/fixtures';

/**
 * T114 [US12] — MVP v1.16 §10 rule P22 (021 FR-083, research R23): `GET /patients/:id/perio-history` returns
 * every completed exam, oldest first, with compact site arrays and the exam's assessment.
 */
describe('GET /patients/:id/perio-history (FR-083)', () => {
  let ctx: PerioContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedPerioContext(app);
  });
  afterAll(disconnectDb);

  const complete = (id: string) => request(app).post(`/api/v1/perio-exams/${id}/complete`).set(bearer(ctx.doctorToken));
  const history = (patientId: string, token = ctx.doctorToken) =>
    request(app).get(`/api/v1/patients/${patientId}/perio-history`).set(bearer(token));

  it('returns only completed exams, oldest first, with compact per-site arrays', async () => {
    const draft = (await startExam(app, ctx)).body.data.id as string;
    const examA = (await startExam(app, ctx)).body.data.id as string;
    await saveTooth(app, ctx.doctorToken, examA, 3, { sites: { mb: { probing_depth: 4, gingival_margin: 1, bleeding: true } } });
    await complete(examA);

    const examB = (await startExam(app, ctx)).body.data.id as string;
    await saveTooth(app, ctx.doctorToken, examB, 3, { sites: { mb: { probing_depth: 3, gingival_margin: 1 } } });
    await complete(examB);

    void draft; // never completed: dropped from the history

    const res = await history(ctx.patientId);
    expect(res.status).toBe(200);
    const exams = res.body.data.exams as Array<Record<string, unknown>>;
    expect(exams.map((e) => e.id)).toEqual([examA, examB]);
    expect(exams.every((e) => (e as { id: string }).id !== draft)).toBe(true);

    const toothA = (exams[0].teeth as Array<Record<string, unknown>>).find((t) => t.tooth_number === 3) as Record<string, unknown>;
    const sitesA = toothA.sites as { pd: (number | null)[]; gm: (number | null)[]; bop: boolean[]; plaque: (boolean | null)[] };
    // SITE_CODES order is mb, b, db, ml, l, dl — mb is index 0.
    expect(sitesA.pd[0]).toBe(4);
    expect(sitesA.gm[0]).toBe(1);
    expect(sitesA.bop[0]).toBe(true);
    expect(sitesA.pd).toHaveLength(6);
    expect(sitesA.bop).toHaveLength(6);
    expect(sitesA.plaque).toHaveLength(6);
  });

  it('includes the exam assessment or null when none exists', async () => {
    const res = await history(ctx.patientId);
    const exams = res.body.data.exams as Array<{ assessment: unknown }>;
    expect(exams.length).toBeGreaterThan(0);
    for (const exam of exams) {
      expect(exam.assessment === null || typeof exam.assessment === 'object').toBe(true);
    }
  });

  it('404s on a patient outside the organisation / branch', async () => {
    const res = await history('00000000-0000-0000-0000-000000000000');
    expect(res.status).toBe(404);
  });

  it('needs perio_chart:read (403 without it)', async () => {
    // The receptionist role has no clinical-chart permissions.
    const res = await history(ctx.patientId, ctx.receptionistToken);
    expect(res.status).toBe(403);
  });
});
