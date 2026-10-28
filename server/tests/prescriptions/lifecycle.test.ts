import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { API, createDraft, createVisit, draftWith, drugOf, issue, seedRxContext, type RxContext, endRunningCourses } from './fixtures';

/**
 * 053 (MVP v1.51 §28 RX8, §18 state machine, §21 Prescriptions 2): draft → issued → cancelled, draft → discarded and nothing else;
 * *Correct* = cancel + a linked draft copy inside the window; a cancelled visit discards its drafts and keeps its issued ones.
 */
describe('prescription lifecycle', () => {
  let ctx: RxContext;

  const cancel = (id: string, reason: string, token = ctx.doctorToken) => request(app).post(`${API}/prescriptions/${id}/cancel`).set(bearer(token)).send({ reason });
  const correct = (id: string, reason = 'Wrong strength', token = ctx.doctorToken) => request(app).post(`${API}/prescriptions/${id}/correct`).set(bearer(token)).send({ reason });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedRxContext(app);
    await startAudit();
  });
  // Each case starts with no running course of the shared patient (RX9 duplicate-course warning).
  beforeEach(() => endRunningCourses(ctx));
  afterAll(disconnectDb);

  it('cancels an issued prescription with a reason of 3–300 characters; its number is kept and never reused', async () => {
    const { draft } = await draftWith(app, ctx);
    const issued = (await issue(app, ctx.doctorToken, draft.id)).body.data;
    expect((await cancel(draft.id, 'no')).status).toBe(400);
    expect((await cancel(draft.id, 'x'.repeat(301))).status).toBe(400);
    const res = await cancel(draft.id, 'Patient allergic — wrong drug');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'cancelled', number: issued.number, cancel_reason: 'Patient allergic — wrong drug', cancelled_by: { id: ctx.doctorUserId } });
    expect(await waitForAudit({ entity_type: 'prescription', action: 'update', entity_id: draft.id, description: { contains: 'update' } })).not.toBeNull();
    // The next one takes the next number.
    const { draft: next } = await draftWith(app, ctx);
    const nextIssued = (await issue(app, ctx.doctorToken, next.id)).body.data;
    expect(Number(nextIssued.number.slice(-5))).toBe(Number(issued.number.slice(-5)) + 1);
  });

  it('allows only the transitions of the state machine', async () => {
    const { draft } = await draftWith(app, ctx);
    // draft → cancelled and draft → corrected: no
    expect((await cancel(draft.id, 'Not issued yet')).status).toBe(409);
    expect((await correct(draft.id)).status).toBe(409);
    await issue(app, ctx.doctorToken, draft.id);
    await cancel(draft.id, 'Changed my mind');
    // cancelled → cancelled, issued, corrected: no
    const again = await cancel(draft.id, 'Again');
    expect(again.status).toBe(409);
    expect(again.body.message).toBe(msg('prescription.not_issued'));
    expect((await issue(app, ctx.doctorToken, draft.id)).status).toBe(409);
    expect((await correct(draft.id)).status).toBe(409);
  });

  it('corrects inside the window: cancels and opens a linked draft copy in one step', async () => {
    const { draft } = await draftWith(app, ctx, 'amoxicillin-500-capsule');
    await issue(app, ctx.doctorToken, draft.id);
    const res = await correct(draft.id);
    expect(res.status).toBe(200);
    expect(res.body.data.cancelled).toMatchObject({ id: draft.id, status: 'cancelled', cancel_reason: 'Wrong strength' });
    expect(res.body.data.draft).toMatchObject({ status: 'draft', supersedes_id: draft.id, items: [expect.objectContaining({ generic_name: 'Amoxicillin', quantity: 15 })] });
    expect(res.body.data.cancelled.superseded_by_id).toBe(res.body.data.draft.id);
    expect(await waitForAudit({ entity_type: 'prescription', action: 'create', entity_id: res.body.data.draft.id })).not.toBeNull();
    // One correction per prescription (`supersedes_id` is unique).
    expect((await correct(draft.id)).status).toBe(409);
  });

  it('refuses a correction once the window has closed, while a cancel stays possible', async () => {
    const visit = await createVisit(ctx);
    const drug = await drugOf(ctx.organizationId, 'paracetamol-500-tablet');
    const created = (await createDraft(app, ctx.doctorToken, visit.id, { items: [{ drug_catalog_item_id: drug.id }] })).body.data;
    await issue(app, ctx.doctorToken, created.id);
    await prisma.encounter.update({ where: { id: visit.id }, data: { status: 'completed', end_time: new Date(Date.now() - 48 * 60 * 60 * 1000) } });
    const refused = await correct(created.id);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toBe(msg('prescription.visit_closed'));
    expect((await cancel(created.id, 'Pharmacy queried it')).status).toBe(200);
  });

  it('a cancelled visit discards its drafts and keeps its issued prescriptions (§21 Prescriptions 2)', async () => {
    const visit = await createVisit(ctx);
    const drug = await drugOf(ctx.organizationId, 'ibuprofen-400-tablet');
    const issuedOne = (await createDraft(app, ctx.doctorToken, visit.id, { items: [{ drug_catalog_item_id: drug.id }] })).body.data;
    await issue(app, ctx.doctorToken, issuedOne.id);
    const draftOne = (await createDraft(app, ctx.doctorToken, visit.id, { items: [{ drug_catalog_item_id: drug.id }] })).body.data;
    const res = await request(app).post(`${API}/encounters/${visit.id}/cancel`).set(bearer(ctx.doctorToken)).send({ reason: 'Patient left' });
    expect(res.status).toBe(200);
    expect((await prisma.prescription.findUniqueOrThrow({ where: { id: draftOne.id } })).deleted_at).not.toBeNull();
    const kept = await request(app).get(`${API}/prescriptions/${issuedOne.id}`).set(bearer(ctx.doctorToken));
    expect(kept.body.data).toMatchObject({ status: 'issued', visit_cancelled: true });
    expect(await waitForAudit({ entity_type: 'prescription', action: 'delete', entity_id: draftOne.id })).not.toBeNull();
  });
});
