import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider } from '../setup/scheduling';
import { msg } from '../setup/i18n';

type Finding = { id: string; name: string; laterality: string | null; tooth_numbers: number[] };

/**
 * 021 US7 (FR-048, MVP v1.16 §9 Diagnosis `laterality`): a finding without teeth — a temporomandibular disorder, a
 * salivary gland condition — may carry its side: left, right, both or not specified. A side and teeth never go together
 * (422 `diagnosis.laterality_with_teeth`, backed by the database CHECK of the hub_cycle migration); the side is returned
 * wherever the finding is read.
 */
describe('encounters: finding laterality', () => {
  let ctx: SeededContext;
  let provider: { id: string; token: string };
  let patientId: string;
  let encounterId: string;

  const add = (body: Record<string, unknown>) => request(app).post(`/api/v1/encounters/${encounterId}/diagnoses`).set(bearer(provider.token)).send(body);
  const update = (id: string, body: Record<string, unknown>) => request(app).put(`/api/v1/diagnoses/${id}`).set(bearer(provider.token)).send(body);
  const refusal = (field: string) => [{ field, message: msg('diagnosis.laterality_with_teeth') }];

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    await loginAs(app);
    const seeded = await seedBranchCalendar(ctx);
    patientId = seeded.patient.id;
    provider = await seedProvider(app, ctx, { schedule: false });
    encounterId = (await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: patientId, chief_complaint: 'Jaw pain' })).body.data.id;
  });
  afterAll(disconnectDb);

  it('records the side of a finding without teeth — each of the four values', async () => {
    const left = await add({ name: 'Temporomandibular joint disorder', laterality: 'left', certainty: 'provisional' });
    expect(left.status).toBe(201);
    expect(left.body.data).toMatchObject({ laterality: 'left', tooth_numbers: [] });

    for (const laterality of ['right', 'bilateral', 'unspecified']) {
      const res = await add({ kind: 'symptom', name: `Swelling (${laterality})`, laterality });
      expect(res.status).toBe(201);
      expect(res.body.data.laterality).toBe(laterality);
    }
    expect((await add({ name: 'Bruxism' })).body.data.laterality).toBeNull();
  });

  it('refuses a side on a finding with teeth (422) and stores nothing', async () => {
    const before = await prisma.diagnosis.count({ where: { encounter_id: encounterId } });
    const res = await add({ name: 'Pericoronitis', tooth_numbers: [32], laterality: 'right' });
    expect(res.status).toBe(422);
    expect(res.body.message).toBe(msg('diagnosis.laterality_with_teeth'));
    expect(res.body.error).toEqual(refusal('laterality'));
    expect(await prisma.diagnosis.count({ where: { encounter_id: encounterId } })).toBe(before);

    expect((await add({ name: 'Sialadenitis', laterality: 'top' })).status).toBe(400);
  });

  it('checks the side against the teeth the finding keeps on update', async () => {
    const finding = (await add({ name: 'Masseter pain', laterality: 'left' })).body.data as Finding;
    expect((await update(finding.id, { laterality: 'bilateral' })).body.data.laterality).toBe('bilateral');

    // Teeth added while the side stays: refused on the teeth.
    const teeth = await update(finding.id, { tooth_numbers: [3] });
    expect(teeth.status).toBe(422);
    expect(teeth.body.error).toEqual(refusal('tooth_numbers'));

    // Teeth with the side cleared in the same write: accepted.
    const moved = await update(finding.id, { tooth_numbers: [3], laterality: null });
    expect(moved.status).toBe(200);
    expect(moved.body.data).toMatchObject({ tooth_numbers: [3], laterality: null });

    // A side on a finding that has teeth: refused on the side.
    const side = await update(finding.id, { laterality: 'right' });
    expect(side.status).toBe(422);
    expect(side.body.error).toEqual(refusal('laterality'));

    // The teeth removed, the side may come back.
    expect((await update(finding.id, { tooth_numbers: [], laterality: 'right' })).body.data).toMatchObject({ tooth_numbers: [], laterality: 'right' });
  });

  it('returns the side on every read of the finding', async () => {
    const created = (await add({ name: 'Parotid swelling', laterality: 'right', certainty: 'suspected' })).body.data as Finding;

    const list = await request(app).get(`/api/v1/encounters/${encounterId}/diagnoses`).set(bearer(provider.token));
    expect(list.body.data.find((d: Finding) => d.id === created.id).laterality).toBe('right');

    const detail = await request(app).get(`/api/v1/encounters/${encounterId}`).set(bearer(provider.token));
    expect(detail.body.data.diagnoses.find((d: Finding) => d.id === created.id).laterality).toBe('right');

    const summary = await request(app).get(`/api/v1/patients/${patientId}/summary`).set(bearer(provider.token));
    expect(summary.status).toBe(200);
    expect(summary.body.data.open_findings.find((d: Finding) => d.id === created.id).laterality).toBe('right');
  });
});
