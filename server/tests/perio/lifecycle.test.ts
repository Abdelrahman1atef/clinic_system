import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { startAudit, waitForAudit } from '../setup/audit';
import { bearer } from '../setup/auth';
import { saveTooth, seedPerioContext, startExam, type PerioContext } from './fixtures';

/** 019 US3 (FR-011, FR-012, FR-012a, P7, P8): complete, reopen, delete. */
describe('perio exam lifecycle', () => {
  let ctx: PerioContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedPerioContext(app);
    await startAudit();
  });
  afterAll(disconnectDb);

  const start = async () => (await startExam(app, ctx)).body.data.id as string;
  const post = (token: string, id: string, action: string) => request(app).post(`/api/v1/perio-exams/${id}/${action}`).set(bearer(token));

  describe('complete', () => {
    it('fixes the summary and completed_* and makes the exam read-only', async () => {
      const id = await start();
      await saveTooth(app, ctx.doctorToken, id, 3, {
        mobility: 1,
        sites: { mb: { probing_depth: 4, gingival_margin: 1, bleeding: true }, b: { probing_depth: 6, gingival_margin: 0 } },
      });
      const res = await post(ctx.doctorToken, id, 'complete');
      expect(res.status).toBe(200);
      expect(res.body.message).toBe('Periodontal exam completed');
      expect(res.body.data).toMatchObject({ status: 'completed', was_completed: true, completed_by: ctx.doctorUserId });
      expect(res.body.data.completed_at).toEqual(expect.any(String));
      expect(res.body.data.summary).toEqual({
        bop_pct: 50, mean_pd: 5, mean_cal: 5.5, sites_ge4: 2, sites_ge6: 1, mobile_teeth: 1, furcation_teeth: 0,
        measured_teeth: 1, measured_sites: 2,
        // 021 P11: no index assessed (null, never 0); one of the two margins shows recession.
        plaque_pct: null, mean_pi: null, mean_gi: null, mean_mpi: null, mean_mbi: null, recession_sites: 1,
      });
      // The stored summary is what a later read returns, unmarked.
      const read = await request(app).get(`/api/v1/perio-exams/${id}`).set(bearer(ctx.doctorToken));
      expect(read.body.data.summary.live).toBeUndefined();
      expect(read.body.data.summary.measured_sites).toBe(2);
    });

    it('can complete an exam with nothing measured', async () => {
      const id = await start();
      const res = await post(ctx.doctorToken, id, 'complete');
      expect(res.status).toBe(200);
      expect(res.body.data.summary).toMatchObject({ measured_sites: 0, measured_teeth: 0, bop_pct: null, mean_pd: null });
    });

    it('answers 409 for an already completed exam', async () => {
      const id = await start();
      await post(ctx.doctorToken, id, 'complete');
      const again = await post(ctx.doctorToken, id, 'complete');
      expect(again.status).toBe(409);
      expect(again.body.message).toBe('Cannot move a periodontal exam from completed to completed.');
    });
  });

  describe('reopen', () => {
    it('is refused for a doctor and for an assistant', async () => {
      const id = await start();
      await post(ctx.doctorToken, id, 'complete');
      expect((await post(ctx.doctorToken, id, 'reopen')).status).toBe(403);
      expect((await post(ctx.assistantToken, id, 'reopen')).status).toBe(403);
      expect((await prisma.perioExam.findUniqueOrThrow({ where: { id } })).status).toBe('completed');
    });

    it('lets an admin return the exam to draft with completed_* cleared and was_completed kept', async () => {
      const id = await start();
      await post(ctx.doctorToken, id, 'complete');
      const res = await post(ctx.adminToken, id, 'reopen');
      expect(res.status).toBe(200);
      expect(res.body.message).toBe('Periodontal exam reopened');
      expect(res.body.data).toMatchObject({ status: 'draft', completed_at: null, completed_by: null, was_completed: true });
      expect(res.body.data.summary.live).toBe(true);
      const row = await prisma.perioExam.findUniqueOrThrow({ where: { id } });
      expect(row.summary).toBeNull();
      // Editable again.
      expect((await saveTooth(app, ctx.doctorToken, id, 3, { mobility: 2 })).status).toBe(200);
    });

    it('answers 409 for a draft', async () => {
      const id = await start();
      const res = await post(ctx.ownerToken, id, 'reopen');
      expect(res.status).toBe(409);
      expect(res.body.message).toBe('Cannot move a periodontal exam from draft to draft.');
    });

    it('keeps the old summary in the audit entry, and completing again fixes a new summary', async () => {
      const id = await start();
      await saveTooth(app, ctx.doctorToken, id, 3, { sites: { mb: { probing_depth: 4 } } });
      const first = await post(ctx.doctorToken, id, 'complete');
      const oldSummary = first.body.data.summary;
      expect(oldSummary.measured_sites).toBe(1);

      await post(ctx.ownerToken, id, 'reopen');
      const entry = await waitForAudit({ action: 'update', entity_type: 'perio_exam', entity_id: id, changes: { path: ['status', 'after'], equals: 'draft' } });
      const changes = entry.changes as Record<string, { before: unknown; after: unknown }>;
      expect(changes.status).toEqual({ before: 'completed', after: 'draft' });
      expect(changes.summary.before).toEqual(oldSummary);
      expect(changes.completed_at.after).toBeNull();

      await saveTooth(app, ctx.doctorToken, id, 4, { sites: { mb: { probing_depth: 7 } } });
      const second = await post(ctx.doctorToken, id, 'complete');
      expect(second.body.data.summary).toMatchObject({ measured_sites: 2, sites_ge6: 1 });
      expect(second.body.data.summary).not.toEqual(oldSummary);
    });
  });

  describe('delete', () => {
    it('soft-deletes a never-completed draft', async () => {
      const id = await start();
      const res = await request(app).delete(`/api/v1/perio-exams/${id}`).set(bearer(ctx.doctorToken));
      expect(res.status).toBe(200);
      expect(res.body.message).toBe('Periodontal exam deleted');
      expect((await prisma.perioExam.findUniqueOrThrow({ where: { id } })).deleted_at).not.toBeNull();
      expect((await request(app).get(`/api/v1/perio-exams/${id}`).set(bearer(ctx.doctorToken))).status).toBe(404);
      const list = await request(app).get(`/api/v1/patients/${ctx.patientId}/perio-exams`).set(bearer(ctx.doctorToken));
      expect(list.body.data.some((row: { id: string }) => row.id === id)).toBe(false);
    });

    it('answers 409 for a completed exam and for a reopened one', async () => {
      const id = await start();
      await post(ctx.doctorToken, id, 'complete');
      const completed = await request(app).delete(`/api/v1/perio-exams/${id}`).set(bearer(ctx.doctorToken));
      expect(completed.status).toBe(409);
      expect(completed.body.message).toBe('Only a draft that was never completed can be deleted');
      await post(ctx.ownerToken, id, 'reopen');
      expect((await request(app).delete(`/api/v1/perio-exams/${id}`).set(bearer(ctx.doctorToken))).status).toBe(409);
      expect((await prisma.perioExam.findUniqueOrThrow({ where: { id } })).deleted_at).toBeNull();
    });
  });

  describe('assistant', () => {
    it('may start, save, complete and delete a draft, but not reopen', async () => {
      const started = await startExam(app, ctx, ctx.patientId, { examiner_id: ctx.doctorUserId }, ctx.assistantToken);
      expect(started.status).toBe(201);
      const id = started.body.data.id;
      expect((await saveTooth(app, ctx.assistantToken, id, 3, { sites: { mb: { probing_depth: 3 } } })).status).toBe(200);
      expect((await post(ctx.assistantToken, id, 'complete')).status).toBe(200);
      expect((await post(ctx.assistantToken, id, 'reopen')).status).toBe(403);

      const draft = await startExam(app, ctx, ctx.patientId, { examiner_id: ctx.doctorUserId }, ctx.assistantToken);
      expect((await request(app).delete(`/api/v1/perio-exams/${draft.body.data.id}`).set(bearer(ctx.assistantToken))).status).toBe(200);
    });
  });
});
