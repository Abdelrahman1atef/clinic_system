import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { saveTooth, seedPerioContext, startExam, type PerioContext } from './fixtures';

type Item = { type: string; ref: { entity_type: string; id: string }; title_key: string; title_params: Record<string, unknown>; status: string };

/** 019 US3 (FR-013, R9): completed exams appear on the patient timeline for perio_chart:read holders only. */
describe('GET /patients/:id/timeline: perio exams', () => {
  let ctx: PerioContext;
  let completedId: string;
  let draftId: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedPerioContext(app);
    const done = await startExam(app, ctx, ctx.patientId, { exam_date: '2030-03-04' });
    completedId = done.body.data.id;
    await saveTooth(app, ctx.doctorToken, completedId, 3, {
      sites: { mb: { probing_depth: 4, bleeding: true }, b: { probing_depth: 2 }, db: { probing_depth: 5 }, ml: { probing_depth: 1 } },
    });
    await request(app).post(`/api/v1/perio-exams/${completedId}/complete`).set(bearer(ctx.doctorToken));
    draftId = (await startExam(app, ctx)).body.data.id;
  });
  afterAll(disconnectDb);

  const timeline = (token: string, query = '') =>
    request(app).get(`/api/v1/patients/${ctx.patientId}/timeline${query}`).set(bearer(token));

  it('lists completed exams only, with title params from the fixed summary', async () => {
    const res = await timeline(ctx.doctorToken, '?types=perio_exam');
    expect(res.status).toBe(200);
    const items = res.body.data.items as Item[];
    expect(items.map((i) => i.ref.id)).toEqual([completedId]);
    expect(items[0]).toMatchObject({
      type: 'perio_exam',
      title_key: 'timeline.perio_exam',
      status: 'completed',
      ref: { entity_type: 'perio_exam', id: completedId },
      title_params: { date: '2030-03-04', bop_pct: 25, sites_4mm: 2 },
    });
    expect(items.some((i) => i.ref.id === draftId)).toBe(false);
  });

  it('is present in the unfiltered timeline for readers', async () => {
    const res = await timeline(ctx.assistantToken);
    expect((res.body.data.items as Item[]).some((i) => i.type === 'perio_exam')).toBe(true);
  });

  it('is hidden without perio_chart:read', async () => {
    const res = await timeline(ctx.receptionistToken);
    expect(res.status).toBe(200);
    expect((res.body.data.items as Item[]).some((i) => i.type === 'perio_exam')).toBe(false);
    const filtered = await timeline(ctx.receptionistToken, '?types=perio_exam');
    expect((filtered.body.data.items as Item[]).length).toBe(0);
  });

  it('drops a reopened exam and shows it again once completed', async () => {
    await request(app).post(`/api/v1/perio-exams/${completedId}/reopen`).set(bearer(ctx.ownerToken));
    expect(((await timeline(ctx.doctorToken, '?types=perio_exam')).body.data.items as Item[]).length).toBe(0);
    await request(app).post(`/api/v1/perio-exams/${completedId}/complete`).set(bearer(ctx.doctorToken));
    expect(((await timeline(ctx.doctorToken, '?types=perio_exam')).body.data.items as Item[]).length).toBe(1);
  });
});
