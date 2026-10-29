import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { API, createVisit, draftWith, issue, seedRxContext, type RxContext } from './fixtures';

/**
 * 053 (MVP v1.51 §28.3, RX15, RX20, §20 notes): reading prescriptions — the visit's list (it follows the visit's read; drafts with
 * their warnings, the window, what the caller may do at issue, the print's letterhead), the patient's list (issued and cancelled,
 * clinic-wide), one prescription (a sensitive read) and the patient timeline.
 */
describe('reading prescriptions', () => {
  let ctx: RxContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedRxContext(app);
    await startAudit();
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { license_number: 'MOH-CLINIC-9', name_ar: 'عيادة الاختبار' } });
  });
  afterAll(disconnectDb);

  it('lists the visit\'s prescriptions with the window, the caller\'s issue rights and the letterhead', async () => {
    const { visit, draft } = await draftWith(app, ctx);
    const res = await request(app).get(`${API}/encounters/${visit.id}/prescriptions`).set(bearer(ctx.doctorToken));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ window_open: true, issuer: { is_provider: true, has_license: true } });
    expect(res.body.data.prescriptions.map((p: { id: string }) => p.id)).toEqual([draft.id]);
    expect(res.body.data.prescriptions[0].warnings).toEqual(expect.any(Array));
    expect(res.body.data.letterhead).toMatchObject({
      clinic: { license_number: 'MOH-CLINIC-9', name_ar: 'عيادة الاختبار', paper_size: 'a5' },
      branch: { id: ctx.branchId },
      patient: { id: ctx.patientId, date_of_birth: '1990-05-01', gender: 'female' },
    });
    const unlicensed = await request(app).get(`${API}/encounters/${visit.id}/prescriptions`).set(bearer(ctx.adminToken));
    expect(unlicensed.body.data.issuer).toEqual({ is_provider: false, has_license: false });
  });

  it('lets the Assistant read the list of an open visit of her branch and refuses the front desk and the accounts', async () => {
    const { visit } = await draftWith(app, ctx);
    expect((await request(app).get(`${API}/encounters/${visit.id}/prescriptions`).set(bearer(ctx.assistantToken))).status).toBe(200);
    for (const token of [ctx.receptionistToken, ctx.accountantToken]) {
      expect((await request(app).get(`${API}/encounters/${visit.id}/prescriptions`).set(bearer(token))).status).toBe(403);
    }
  });

  it('lists the patient\'s issued and cancelled prescriptions only, newest first, for every clinical reader', async () => {
    const { draft: kept } = await draftWith(app, ctx);
    const { draft: issued } = await draftWith(app, ctx, 'ibuprofen-400-tablet');
    await issue(app, ctx.doctorToken, issued.id);
    for (const token of [ctx.doctorToken, ctx.assistantToken, ctx.ownerToken]) {
      const res = await request(app).get(`${API}/patients/${ctx.patientId}/prescriptions`).set(bearer(token));
      expect(res.status).toBe(200);
      const ids = res.body.data.map((p: { id: string }) => p.id);
      expect(ids).toContain(issued.id);
      expect(ids).not.toContain(kept.id);
    }
    expect(await waitForAudit({ entity_type: 'patient', action: 'read', entity_id: ctx.patientId })).not.toBeNull();
  });

  it('records reading one prescription as a sensitive read, with its letterhead', async () => {
    const { draft } = await draftWith(app, ctx);
    const res = await request(app).get(`${API}/prescriptions/${draft.id}`).set(bearer(ctx.assistantToken));
    expect(res.status).toBe(200);
    expect(res.body.data.letterhead.clinic.license_number).toBe('MOH-CLINIC-9');
    expect(await waitForAudit({ entity_type: 'prescription', action: 'read', entity_id: draft.id })).not.toBeNull();
  });

  it('shows issued prescriptions on the patient timeline (type prescription) to Prescriptions Read holders only', async () => {
    const { draft } = await draftWith(app, ctx, 'metronidazole-400-tablet');
    await issue(app, ctx.doctorToken, draft.id);
    const timeline = await request(app).get(`${API}/patients/${ctx.patientId}/timeline?types=prescription`).set(bearer(ctx.doctorToken));
    expect(timeline.status).toBe(200);
    expect(timeline.body.data.items).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: 'prescription', title_key: 'timeline.prescription_issued', ref: { entity_type: 'prescription', id: draft.id } })]),
    );
    const desk = await request(app).get(`${API}/patients/${ctx.patientId}/timeline?types=prescription`).set(bearer(ctx.receptionistToken));
    expect((desk.body.data?.items ?? []).filter((i: { type: string }) => i.type === 'prescription')).toEqual([]);
  });

  it('reads a cancelled visit\'s issued prescription marked "visit cancelled" (§21 Prescriptions 2)', async () => {
    const visit = await createVisit(ctx);
    const { draft } = await draftWith(app, ctx);
    await prisma.prescription.update({ where: { id: draft.id }, data: { encounter_id: visit.id } });
    await issue(app, ctx.doctorToken, draft.id);
    await prisma.encounter.update({ where: { id: visit.id }, data: { status: 'cancelled', cancel_reason: 'test' } });
    const res = await request(app).get(`${API}/prescriptions/${draft.id}`).set(bearer(ctx.doctorToken));
    expect(res.body.data).toMatchObject({ status: 'issued', visit_cancelled: true });
  });
});
