import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider } from '../setup/scheduling';
import { startAudit, waitForAudit } from '../setup/audit';

/** Spec §9 rule 5 + §21 case (US2, SC-001). */
describe('encounters: diagnoses', () => {
  let ctx: SeededContext;
  let provider: { id: string; token: string };
  let patientId: string;
  let encounterId: string;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    await loginAs(app);
    const seeded = await seedBranchCalendar(ctx);
    patientId = seeded.patient.id;
    provider = await seedProvider(app, ctx, { schedule: false });
    await prisma.user.update({ where: { id: ctx.userId }, data: { is_provider: true } });
    const created = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: patientId, chief_complaint: 'Diagnostic visit' });
    encounterId = created.body.data.id;
  });
  afterAll(disconnectDb);

  it('adds, lists, updates and soft-deletes a diagnosis; audits the create', async () => {
    const created = await request(app).post(`/api/v1/encounters/${encounterId}/diagnoses`).set(bearer(provider.token)).send({ name: 'Pulpitis', type: 'primary', severity: 'moderate' });
    expect(created.status).toBe(201);
    expect(created.body.data.patient_id).toBe(patientId);

    const list = await request(app).get(`/api/v1/encounters/${encounterId}/diagnoses`).set(bearer(provider.token));
    expect(list.body.data.some((d: { id: string }) => d.id === created.body.data.id)).toBe(true);

    const updated = await request(app).put(`/api/v1/diagnoses/${created.body.data.id}`).set(bearer(provider.token)).send({ notes: 'Prescribed antibiotics' });
    expect(updated.status).toBe(200);
    expect(updated.body.data.notes).toBe('Prescribed antibiotics');

    const removed = await request(app).delete(`/api/v1/diagnoses/${created.body.data.id}`).set(bearer(provider.token));
    expect(removed.status).toBe(200);
    expect(removed.body.data.id).toBe(created.body.data.id);

    const listAfter = await request(app).get(`/api/v1/encounters/${encounterId}/diagnoses`).set(bearer(provider.token));
    expect(listAfter.body.data.some((d: { id: string }) => d.id === created.body.data.id)).toBe(false);

    const audited = await waitForAudit({ entity_type: 'diagnosis', entity_id: created.body.data.id, action: 'create' });
    expect(audited).toBeTruthy();
  });

  it('keeps one finding across teeth and allows extending the original', async () => {
    const add = (tooth_numbers: number[]) => request(app).post(`/api/v1/encounters/${encounterId}/diagnoses`)
      .set(bearer(provider.token)).send({ name: 'Tooth sensitivity', kind: 'symptom', tooth_numbers });
    // The duplicate rule is tooth-specific, so these concurrent requests must overlap.
    const results = await Promise.all([add([3, 4]), add([4, 5])]);
    expect(results.map((res) => res.status).sort()).toEqual([201, 409]);
    const finding = results.find((res) => res.status === 201)?.body.data;
    const updated = await request(app).put(`/api/v1/diagnoses/${finding.id}`).set(bearer(provider.token))
      .send({ tooth_numbers: [3, 4, 5], expected_updated_at: finding.updated_at });
    expect(updated.status).toBe(200);
    expect(updated.body.data.tooth_numbers).toEqual([3, 4, 5]);
    expect((await add([4, 5])).status).toBe(409);
  });

  it('refuses writes against a completed encounter', async () => {
    const encounter = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: patientId, chief_complaint: 'Closing soon' });
    const id = encounter.body.data.id;
    await request(app).post(`/api/v1/encounters/${id}/complete`).set(bearer(provider.token)).send();

    const res = await request(app).post(`/api/v1/encounters/${id}/diagnoses`).set(bearer(provider.token)).send({ name: 'Too late' });
    expect(res.status).toBe(409);
  });
});
