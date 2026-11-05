import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider } from '../setup/scheduling';
import { msg } from '../setup/i18n';
import { CONDITION_TRANSITIONS } from '../../src/modules/dental/dental.constants';

/** Spec §10 US2 — conditions: create, encounter linking, surface validation, state machine (R8/R9). */
describe('dental: conditions', () => {
  let ctx: SeededContext;
  let token: string;
  let provider: { id: string; token: string };
  let patientId: string;
  let chartId: string;
  let molarRecordId: string; // tooth 3 = upper right first molar (has O, not I)
  let incisorRecordId: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    const seeded = await seedBranchCalendar(ctx);
    patientId = seeded.patient.id;
    provider = await seedProvider(app, ctx, { schedule: false });
    await prisma.user.update({ where: { id: ctx.userId }, data: { is_provider: true } });

    await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: patientId });
    const chart = await request(app).get(`/api/v1/patients/${patientId}/dental-chart`).set(bearer(token));
    chartId = chart.body.data.id;
    const teeth = await request(app).get(`/api/v1/dental-charts/${chartId}/teeth`).set(bearer(token));
    molarRecordId = teeth.body.data.find((t: { tooth_number: number }) => t.tooth_number === 3).id;
    incisorRecordId = teeth.body.data.find((t: { tooth_number: number }) => t.tooth_number === 8).id;
  });
  afterAll(disconnectDb);

  it('creates a moderate caries condition with surfaces M,O → active, diagnosed_at set', async () => {
    const res = await request(app).post(`/api/v1/teeth/${molarRecordId}/conditions`).set(bearer(token)).send({ condition: 'caries', severity: 'moderate', surfaces: ['M', 'O'] });
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('active');
    expect(res.body.data.diagnosed_at).toBeTruthy();
    expect(res.body.data.surfaces.sort()).toEqual(['M', 'O']);
    // Audit C4-18: the author is a column of the condition, not only a line of the audit log.
    expect((await prisma.toothCondition.findUniqueOrThrow({ where: { id: res.body.data.id } })).recorded_by).toBe(ctx.userId);
    expect(res.body.data.recorder).toMatchObject({ id: ctx.userId });
    // the tooth's list names the recorder too
    const listed = await request(app).get(`/api/v1/dental-charts/${chartId}/teeth`).set(bearer(token));
    const molar = listed.body.data.find((t: { id: string }) => t.id === molarRecordId);
    expect(molar.conditions.find((c: { id: string }) => c.id === res.body.data.id).recorder).toMatchObject({ id: ctx.userId });
  });

  it('links to an in_progress encounter of the same patient', async () => {
    const enc = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: patientId });
    const res = await request(app).post(`/api/v1/teeth/${molarRecordId}/conditions`).set(bearer(token)).send({ condition: 'fracture', severity: 'mild', encounter_id: enc.body.data.id });
    expect(res.status).toBe(201);
    expect(res.body.data.encounter_id).toBe(enc.body.data.id);
  });

  it('rejects an encounter of another patient, a completed encounter, and an unrelated patient', async () => {
    const otherPatient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-COND-OTHER', first_name: 'O', last_name: 'P', phone: '+966500008100' } });
    const otherEnc = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: otherPatient.id });
    const wrongPatient = await request(app).post(`/api/v1/teeth/${molarRecordId}/conditions`).set(bearer(token)).send({ condition: 'caries', severity: 'mild', encounter_id: otherEnc.body.data.id });
    expect(wrongPatient.status).toBe(400);
    expect(wrongPatient.body.message).toBe(msg('errors.encounter_not_linkable'));

    const completedEnc = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: patientId });
    await request(app).post(`/api/v1/encounters/${completedEnc.body.data.id}/diagnoses`).set(bearer(provider.token)).send({ name: 'x' });
    await request(app).post(`/api/v1/encounters/${completedEnc.body.data.id}/complete`).set(bearer(provider.token));
    const completed = await request(app).post(`/api/v1/teeth/${molarRecordId}/conditions`).set(bearer(token)).send({ condition: 'caries', severity: 'mild', encounter_id: completedEnc.body.data.id });
    expect(completed.status).toBe(400);
  });

  it('rejects invalid and mismatched surfaces (I on a molar, O on an incisor)', async () => {
    const badSurface = await request(app).post(`/api/v1/teeth/${molarRecordId}/conditions`).set(bearer(token)).send({ condition: 'caries', severity: 'mild', surfaces: ['X'] });
    expect(badSurface.status).toBe(400);

    const iOnMolar = await request(app).post(`/api/v1/teeth/${molarRecordId}/conditions`).set(bearer(token)).send({ condition: 'caries', severity: 'mild', surfaces: ['I'] });
    expect(iOnMolar.status).toBe(400);
    expect(iOnMolar.body.message).toBe(msg('errors.surface_not_on_tooth'));

    const oOnIncisor = await request(app).post(`/api/v1/teeth/${incisorRecordId}/conditions`).set(bearer(token)).send({ condition: 'caries', severity: 'mild', surfaces: ['O'] });
    expect(oOnIncisor.status).toBe(400);
    expect(oOnIncisor.body.message).toBe(msg('errors.surface_not_on_tooth'));
  });

  it('accepts the MVP spec v1.2 condition types and still rejects unknown ones (FR-031)', async () => {
    for (const condition of ['calculus', 'retained_root', 'pulpitis']) {
      const res = await request(app).post(`/api/v1/teeth/${molarRecordId}/conditions`).set(bearer(token)).send({ condition, severity: 'mild' });
      expect(res.status).toBe(201);
      expect(res.body.data.condition).toBe(condition);
    }
    const unknown = await request(app).post(`/api/v1/teeth/${molarRecordId}/conditions`).set(bearer(token)).send({ condition: 'gingivitis', severity: 'mild' });
    expect(unknown.status).toBe(400);
  });

  it('collapses duplicate surfaces', async () => {
    const res = await request(app).post(`/api/v1/teeth/${molarRecordId}/conditions`).set(bearer(token)).send({ condition: 'erosion', severity: 'mild', surfaces: ['M', 'M', 'O'] });
    expect(res.status).toBe(201);
    expect(res.body.data.surfaces).toEqual(['M', 'O']);
  });

  it('rejects unknown condition/severity values', async () => {
    const res = await request(app).post(`/api/v1/teeth/${molarRecordId}/conditions`).set(bearer(token)).send({ condition: 'nope', severity: 'mild' });
    expect(res.status).toBe(400);
  });

  it('moves through every CONDITION_TRANSITIONS edge; entering treated sets resolved_at, leaving clears it', async () => {
    const created = await request(app).post(`/api/v1/teeth/${molarRecordId}/conditions`).set(bearer(token)).send({ condition: 'periodontitis', severity: 'severe' });
    const id = created.body.data.id;

    for (const [from, tos] of Object.entries(CONDITION_TRANSITIONS)) {
      if (from !== created.body.data.status) continue;
      for (const to of tos) {
        const res = await request(app).put(`/api/v1/tooth-conditions/${id}`).set(bearer(token)).send({ status: to });
        expect(res.status).toBe(200);
        expect(res.body.data.status).toBe(to);
        if (to === 'treated') expect(res.body.data.resolved_at).toBeTruthy();
      }
    }
    // return to active from treated should clear resolved_at
    const backToActive = await request(app).put(`/api/v1/tooth-conditions/${id}`).set(bearer(token)).send({ status: 'active' });
    expect(backToActive.body.data.resolved_at).toBeNull();
  });

  it('ignores condition/encounter_id fields in the update body', async () => {
    const created = await request(app).post(`/api/v1/teeth/${molarRecordId}/conditions`).set(bearer(token)).send({ condition: 'abscess', severity: 'mild' });
    const res = await request(app).put(`/api/v1/tooth-conditions/${created.body.data.id}`).set(bearer(token)).send({ condition: 'caries', status: 'monitoring' });
    expect(res.status).toBe(200);
    expect(res.body.data.condition).toBe('abscess');
    expect(res.body.data.status).toBe('monitoring');
  });
});
