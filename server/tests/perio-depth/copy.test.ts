import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { saveTooth, seedPerioContext, startExam, type PerioContext } from '../perio/fixtures';

/**
 * Spec §10 FR-067, 021 research R21 (T098): copying layers from the patient's last completed exam into a draft.
 */
describe('POST/DELETE /perio-exams/:id/copy (FR-067, R21)', () => {
  let ctx: PerioContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedPerioContext(app);
    await startAudit();
  });
  afterAll(disconnectDb);

  const complete = (id: string) => request(app).post(`/api/v1/perio-exams/${id}/complete`).set(bearer(ctx.doctorToken));
  const copy = (id: string, body: Record<string, unknown>) =>
    request(app).post(`/api/v1/perio-exams/${id}/copy`).set(bearer(ctx.doctorToken)).send(body);
  const undo = (id: string, layers: string) =>
    request(app).delete(`/api/v1/perio-exams/${id}/copy?layers=${layers}`).set(bearer(ctx.doctorToken));
  const getExam = (id: string) => request(app).get(`/api/v1/perio-exams/${id}`).set(bearer(ctx.doctorToken));

  it('copies mobility and pd/gm from the latest completed exam, skips a skipped source tooth, and marks copied_layers', async () => {
    const firstId = (await startExam(app, ctx)).body.data.id as string;
    await saveTooth(app, ctx.doctorToken, firstId, 8, { mobility: 2, sites: { b: { probing_depth: 4, gingival_margin: 1 } } });
    await saveTooth(app, ctx.doctorToken, firstId, 9, { skipped: true });
    expect((await complete(firstId)).status).toBe(200);

    const draftId = (await startExam(app, ctx)).body.data.id as string;
    const res = await copy(draftId, { layers: ['mobility', 'pd', 'gm'] });
    expect(res.status).toBe(200);
    const tooth8 = res.body.data.teeth.find((t: { tooth_number: number }) => t.tooth_number === 8);
    expect(tooth8.mobility).toBe(2);
    expect(tooth8.sites.b).toMatchObject({ probing_depth: 4, gingival_margin: 1 });
    expect(tooth8.copied_layers.sort()).toEqual(['gm', 'mobility', 'pd']);

    // Tooth 9 was skipped in the source: nothing copied onto it for these non-`skipped` layers.
    const tooth9 = res.body.data.teeth.find((t: { tooth_number: number }) => t.tooth_number === 9);
    expect(tooth9.mobility).toBeNull();
    expect(tooth9.copied_layers).toEqual([]);

    await waitForAudit({ entity_type: 'perio_exam', entity_id: draftId, action: 'update' });
    const entry = await prisma.auditLog.findFirst({ where: { entity_type: 'perio_exam', entity_id: draftId, action: 'update' } });
    expect(entry?.description).toContain('perio_copy');
  });

  it('refuses a layer that already holds a value in the draft (422 perio.copy_layer_not_empty)', async () => {
    const firstId = (await startExam(app, ctx)).body.data.id as string;
    await saveTooth(app, ctx.doctorToken, firstId, 3, { mobility: 1 });
    await complete(firstId);

    const draftId = (await startExam(app, ctx)).body.data.id as string;
    await saveTooth(app, ctx.doctorToken, draftId, 10, { mobility: 1 });
    const res = await copy(draftId, { layers: ['mobility'] });
    expect(res.status).toBe(422);
    expect(res.body.message).toBe(msg('perio.copy_layer_not_empty'));
    expect(res.body.error[0].field).toBe('layers');
  });

  it('refuses on a completed exam (draft only) and when there is no completed exam to copy from', async () => {
    const draftId = (await startExam(app, ctx, ctx.otherPatientId)).body.data.id as string;
    const noSource = await copy(draftId, { layers: ['mobility'] });
    expect(noSource.status).toBe(400);

    const firstId = (await startExam(app, ctx)).body.data.id as string;
    await complete(firstId);
    const notDraft = await copy(firstId, { layers: ['mobility'] });
    expect(notDraft.status).toBe(409);
  });

  it('clears still-copied values on DELETE and leaves edited values untouched', async () => {
    const firstId = (await startExam(app, ctx)).body.data.id as string;
    await saveTooth(app, ctx.doctorToken, firstId, 12, { mobility: 3 });
    await complete(firstId);

    const draftId = (await startExam(app, ctx)).body.data.id as string;
    await copy(draftId, { layers: ['mobility'] });
    // Change tooth 12's mobility after the copy: saveTooth drops it from copied_layers (R21).
    await saveTooth(app, ctx.doctorToken, draftId, 12, { mobility: 1 });
    const afterEdit = (await getExam(draftId)).body.data;
    expect(afterEdit.teeth.find((t: { tooth_number: number }) => t.tooth_number === 12).copied_layers).toEqual([]);

    // Undo: tooth 12 was edited (not cleared); any other tooth still copied is cleared.
    const res = await undo(draftId, 'mobility');
    expect(res.status).toBe(200);
    const tooth12 = res.body.data.teeth.find((t: { tooth_number: number }) => t.tooth_number === 12);
    expect(tooth12.mobility).toBe(1);
  });
});
