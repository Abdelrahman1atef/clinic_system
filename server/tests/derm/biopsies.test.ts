import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { createEncounter, createLesion, createProcedure, daysAgo, seedDermContext, today, type DermContext } from './fixtures';

/** 038 (MVP v1.34 §27.3 DM7): a biopsy is tracked until its result is recorded and the patient told. */
describe('dermatology biopsies', () => {
  let ctx: DermContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedDermContext(app);
    await startAudit();
  });
  afterAll(disconnectDb);

  const take = (token: string, lesionId: string, body: Record<string, unknown> = {}) =>
    request(app).post(`/api/v1/derm-lesions/${lesionId}/biopsies`).set(bearer(token)).send({ taken_on: today(), method: 'punch', laboratory: 'Gulf Path Lab', specimen_label: 'S-1', ...body });
  const result = (token: string, id: string, body: Record<string, unknown>) => request(app).post(`/api/v1/derm-biopsies/${id}/result`).set(bearer(token)).send(body);
  const notified = (token: string, id: string, body: Record<string, unknown>) => request(app).post(`/api/v1/derm-biopsies/${id}/notified`).set(bearer(token)).send(body);
  const followUpKinds = async (token: string) => {
    const res = await request(app).get('/api/v1/follow-ups').set(bearer(token));
    return (res.body.data.items as { kind: string; id: string; overdue: boolean; follow_up_notes: string }[]).filter((r) => r.kind === 'biopsy');
  };
  const alertsOf = async (token: string) => JSON.stringify((await request(app).get('/api/v1/users/me/alerts').set(bearer(token))).body.data);

  it('records a biopsy awaiting its result, shown on the follow-up list and in the lesion', async () => {
    const lesion = (await createLesion(app, ctx.doctorToken, ctx.patientId)).body.data;
    const res = await take(ctx.doctorToken, lesion.id);
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: 'awaiting_result', method: 'punch', laboratory: 'Gulf Path Lab', taken_on: today() });
    const rows = await followUpKinds(ctx.doctorToken);
    expect(rows.find((r) => r.id === res.body.data.id)).toMatchObject({ overdue: false, follow_up_notes: expect.stringContaining('awaiting_result') });
    const skin = await request(app).get(`/api/v1/patients/${ctx.patientId}/skin`).set(bearer(ctx.doctorToken));
    expect(skin.body.data.lesions.find((l: { id: string }) => l.id === lesion.id).open_biopsy).toBe(true);
    expect(await waitForAudit({ entity_type: 'derm_biopsy', entity_id: res.body.data.id, action: 'create' })).not.toBeNull();
  });

  it('keeps biopsy rows off the follow-up list of roles without the dermatology grant', async () => {
    expect(await followUpKinds(ctx.receptionistToken)).toEqual([]);
  });

  it('raises an overdue alert after 14 days without a result, for the doctor who took it and the Owner', async () => {
    const lesion = (await createLesion(app, ctx.doctorToken, ctx.patientId)).body.data;
    const biopsy = (await take(ctx.doctorToken, lesion.id, { taken_on: daysAgo(15) })).body.data;
    expect(await alertsOf(ctx.doctorToken)).toContain(`lesion=${lesion.id}`);
    expect(await alertsOf(ctx.ownerToken)).toContain(`lesion=${lesion.id}`);
    expect(await alertsOf(ctx.assistantToken)).not.toContain('biopsy_overdue');
    const rows = await followUpKinds(ctx.doctorToken);
    expect(rows.find((r) => r.id === biopsy.id)?.overdue).toBe(true);

    // Audit CLN-10 (D10): the result does not close the loop - the alert (now worded for the untold result) and the row stay until the patient is told.
    const done = await result(ctx.doctorToken, biopsy.id, { resulted_on: today(), diagnosis_text: 'Compound naevus', margins: 'not_stated' });
    expect(done.status).toBe(200);
    expect(done.body.data).toMatchObject({ status: 'resulted', margins: 'not_stated', diagnosis: { name: 'Compound naevus' } });
    expect(await alertsOf(ctx.doctorToken)).toContain('biopsy_result_untold');
    expect(await alertsOf(ctx.doctorToken)).toContain(`lesion=${lesion.id}`);
    const pending = (await followUpKinds(ctx.doctorToken)).find((r) => r.id === biopsy.id);
    expect(pending?.follow_up_notes).toContain('patient_to_be_told');

    const told = await notified(ctx.doctorToken, biopsy.id, { patient_informed_on: today(), patient_informed_how: 'phone' });
    expect(told.status).toBe(200);
    expect(told.body.data).toMatchObject({ patient_informed_on: today(), patient_informed_how: 'phone' });
    expect((await followUpKinds(ctx.doctorToken)).find((r) => r.id === biopsy.id)).toBeUndefined();
    expect(await alertsOf(ctx.doctorToken)).not.toContain(`lesion=${lesion.id}`);
    expect((await notified(ctx.doctorToken, biopsy.id, { patient_informed_on: today(), patient_informed_how: 'phone' })).status).toBe(409);
  });

  it('clears the warning flag on a result and marks an excision with clear margins as excised', async () => {
    const lesion = (await createLesion(app, ctx.doctorToken, ctx.patientId)).body.data;
    await request(app).post(`/api/v1/derm-lesions/${lesion.id}/observations`).set(bearer(ctx.doctorToken)).send({ observed_on: today(), border_irregular: 'yes' });
    const biopsy = (await take(ctx.doctorToken, lesion.id, { method: 'excisional' })).body.data;
    const item = await prisma.clinicalCatalogItem.findFirstOrThrow({ where: { organization_id: ctx.organizationId, code: 'D22.5' } });
    const res = await result(ctx.doctorToken, biopsy.id, { resulted_on: today(), diagnosis_item_id: item.id, margins: 'clear' });
    expect(res.status).toBe(200);
    expect(res.body.data.diagnosis).toMatchObject({ code: 'D22.5' });
    const after = await request(app).get(`/api/v1/derm-lesions/${lesion.id}`).set(bearer(ctx.doctorToken));
    expect(after.body.data).toMatchObject({ warning_abcde: false, status: 'excised', status_on: today() });
    expect(after.body.data.biopsies[0]).toMatchObject({ id: biopsy.id, status: 'resulted' });
  });

  it('enforces the state machine and the result rules', async () => {
    const lesion = (await createLesion(app, ctx.doctorToken, ctx.patientId)).body.data;
    const biopsy = (await take(ctx.doctorToken, lesion.id, { taken_on: daysAgo(3) })).body.data;
    expect((await notified(ctx.doctorToken, biopsy.id, { patient_informed_on: today(), patient_informed_how: 'phone' })).status).toBe(409);
    expect((await result(ctx.doctorToken, biopsy.id, { resulted_on: today(), margins: 'clear' })).status).toBe(400); // no diagnosis
    expect((await result(ctx.doctorToken, biopsy.id, { resulted_on: daysAgo(5), diagnosis_text: 'x', margins: 'clear' })).status).toBe(400); // before biopsy
    expect((await result(ctx.doctorToken, biopsy.id, { resulted_on: today(), diagnosis_text: 'x', margins: 'perfect' })).status).toBe(400);
    expect((await request(app).post(`/api/v1/derm-biopsies/${biopsy.id}/cancel`).set(bearer(ctx.doctorToken)).send({ reason: 'x' })).status).toBe(400);
    const cancelled = await request(app).post(`/api/v1/derm-biopsies/${biopsy.id}/cancel`).set(bearer(ctx.doctorToken)).send({ reason: 'Specimen lost in transport' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data).toMatchObject({ status: 'cancelled', cancel_reason: 'Specimen lost in transport' });
    expect((await followUpKinds(ctx.doctorToken)).find((r) => r.id === biopsy.id)).toBeUndefined();
    expect((await result(ctx.doctorToken, biopsy.id, { resulted_on: today(), diagnosis_text: 'x', margins: 'clear' })).status).toBe(409);
  });

  it('links the charged procedure and refuses another patient\'s or a cancelled one', async () => {
    const lesion = (await createLesion(app, ctx.doctorToken, ctx.patientId)).body.data;
    const visit = await createEncounter(ctx);
    const procedure = await createProcedure(ctx, visit.id);
    const ok = await take(ctx.doctorToken, lesion.id, { encounter_id: visit.id, procedure_id: procedure.id });
    expect(ok.status).toBe(201);
    expect(ok.body.data).toMatchObject({ encounter_id: visit.id, procedure_id: procedure.id });
    const otherVisit = await createEncounter(ctx, ctx.otherPatientId);
    const foreign = await createProcedure(ctx, otherVisit.id, ctx.otherPatientId);
    expect((await take(ctx.doctorToken, lesion.id, { procedure_id: foreign.id })).status).toBe(400);
    const cancelled = await createProcedure(ctx, visit.id, ctx.patientId, 'cancelled');
    expect((await take(ctx.doctorToken, lesion.id, { procedure_id: cancelled.id })).status).toBe(400);
  });

  it('refuses the assistant and the receptionist, and a future biopsy date', async () => {
    const lesion = (await createLesion(app, ctx.doctorToken, ctx.patientId)).body.data;
    expect((await take(ctx.assistantToken, lesion.id)).status).toBe(403);
    expect((await take(ctx.receptionistToken, lesion.id)).status).toBe(403);
    expect((await take(ctx.doctorToken, lesion.id, { taken_on: '2999-01-01' })).status).toBe(400);
    expect((await take(ctx.doctorToken, lesion.id, { method: 'laser' })).status).toBe(400);
  });

  it('puts lesions, observations and biopsies on the patient timeline for readers only', async () => {
    const timeline = await request(app).get(`/api/v1/patients/${ctx.patientId}/timeline`).set(bearer(ctx.doctorToken));
    expect(timeline.status).toBe(200);
    const keys = JSON.stringify(timeline.body.data);
    expect(keys).toContain('timeline.derm_lesion_added');
    expect(keys).toContain('timeline.derm_biopsy_resulted');
    const reception = await request(app).get(`/api/v1/patients/${ctx.patientId}/timeline`).set(bearer(ctx.receptionistToken));
    expect(JSON.stringify(reception.body.data ?? {})).not.toContain('timeline.derm_');
  });
});
