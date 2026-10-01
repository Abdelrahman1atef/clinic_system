import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { startAudit, waitForAudit } from '../setup/audit';
import { bearer } from '../setup/auth';
import { seedPerioContext, startExam, type PerioContext } from './fixtures';

/** 019 research R5: the audit registry records every perio_exam write and the sensitive read. */
describe('perio exam audit registry', () => {
  let ctx: PerioContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedPerioContext(app);
    await startAudit();
  });
  afterAll(disconnectDb);

  it('audits start as a create, header edits as updates with a diff, and a detail read', async () => {
    const started = await startExam(app, ctx);
    const id = started.body.data.id;
    const created = await waitForAudit({ action: 'create', entity_type: 'perio_exam', entity_id: id });
    expect(created.user_id).toBe(ctx.doctorUserId);

    await request(app).put(`/api/v1/perio-exams/${id}`).set(bearer(ctx.doctorToken)).send({ notes: 'first visit', exam_date: '2030-06-07' });
    const updated = await waitForAudit({ action: 'update', entity_type: 'perio_exam', entity_id: id, changes: { path: ['notes', 'after'], equals: 'first visit' } });
    const changes = updated.changes as Record<string, { before: unknown; after: unknown }>;
    expect(changes.notes).toEqual({ before: null, after: 'first visit' });
    expect(changes.exam_date.after).toBe('2030-06-07');

    await request(app).get(`/api/v1/perio-exams/${id}`).set(bearer(ctx.doctorToken));
    await waitForAudit({ action: 'read', entity_type: 'perio_exam', entity_id: id });
  });

  it('audits complete, reopen and delete', async () => {
    const id = (await startExam(app, ctx)).body.data.id;
    await request(app).post(`/api/v1/perio-exams/${id}/complete`).set(bearer(ctx.doctorToken));
    const completed = await waitForAudit({ action: 'update', entity_type: 'perio_exam', entity_id: id, changes: { path: ['status', 'after'], equals: 'completed' } });
    const completeChanges = completed.changes as Record<string, { before: unknown; after: unknown }>;
    expect(completeChanges.status.before).toBe('draft');
    expect(completeChanges.was_completed).toEqual({ before: false, after: true });
    expect(completeChanges.completed_by.after).toBe(ctx.doctorUserId);

    await request(app).post(`/api/v1/perio-exams/${id}/reopen`).set(bearer(ctx.ownerToken));
    const reopened = await waitForAudit({ action: 'update', entity_type: 'perio_exam', entity_id: id, changes: { path: ['status', 'after'], equals: 'draft' } });
    expect((reopened.changes as Record<string, { before: unknown }>).completed_by.before).toBe(ctx.doctorUserId);

    const draft = (await startExam(app, ctx)).body.data.id;
    await request(app).delete(`/api/v1/perio-exams/${draft}`).set(bearer(ctx.doctorToken));
    const deleted = await waitForAudit({ action: 'delete', entity_type: 'perio_exam', entity_id: draft });
    const deleteChanges = deleted.changes as Record<string, { before: unknown; after: unknown }>;
    expect(deleteChanges.deleted_at.before).toBeNull();
    expect(deleteChanges.deleted_at.after).not.toBeNull();
  });
});
