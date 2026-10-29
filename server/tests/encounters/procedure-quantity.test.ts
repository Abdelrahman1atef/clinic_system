import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider } from '../setup/scheduling';
import { msg } from '../setup/i18n';

/**
 * 051 (MVP v1.49 §9 rule 27, §21 Encounter 10; spec FR-014): one procedure per tooth. A new procedure with a tooth and a
 * kind that does not span teeth is quantity 1; spanning work (§10 rule 15 `covered_teeth` kinds) and services without a
 * tooth keep a free quantity; an edit may not raise a toothed row above 1 nor put a tooth on a row above 1, and rows
 * recorded before v1.49 keep theirs.
 */
describe('051: quantity follows the teeth (MVP v1.49 §9 rule 27)', () => {
  let ctx: SeededContext;
  let token: string;
  let provider: { id: string; token: string };
  let patientId: string;
  let encounterId: string;
  let chartId: string;

  const addProcedure = (body: Record<string, unknown>) =>
    request(app).post(`/api/v1/encounters/${encounterId}/procedures`).set(bearer(provider.token)).send({ name: 'Filling', unit_price: '100.00', ...body });
  const updateProcedure = (id: string, body: Record<string, unknown>) => request(app).put(`/api/v1/procedures/${id}`).set(bearer(provider.token)).send(body);
  const perTooth = [{ field: 'quantity', message: msg('errors.quantity_per_tooth') }];

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    const seeded = await seedBranchCalendar(ctx);
    patientId = seeded.patient.id;
    provider = await seedProvider(app, ctx, { schedule: false });
    encounterId = (await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: patientId, chief_complaint: 'Three fillings' })).body.data.id;
    chartId = (await request(app).get(`/api/v1/patients/${patientId}/dental-chart`).set(bearer(token))).body.data.id;
  });
  afterAll(disconnectDb);

  it('refuses a toothed service of quantity 2 (400 field quantity) and saves nothing', async () => {
    const before = await prisma.procedure.count({ where: { encounter_id: encounterId } });
    const res = await addProcedure({ tooth_number: 14, quantity: 2 });
    expect(res.status).toBe(400);
    expect(res.body.error).toEqual(perTooth);
    expect(await prisma.procedure.count({ where: { encounter_id: encounterId } })).toBe(before);

    const dental = await addProcedure({ tooth_number: 14, quantity: 2, dental: { kind: 'filling', material_code: 'composite' } });
    expect(dental.status).toBe(400);
    expect(dental.body.error).toEqual(perTooth);
  });

  it('accepts quantity 1 on a tooth and any quantity without a tooth', async () => {
    const toothed = await addProcedure({ tooth_number: 14, quantity: 1 });
    expect(toothed.status).toBe(201);
    expect(toothed.body.data.total_price).toBe('100.00');
    const toothless = await addProcedure({ name: 'Fluoride varnish', quantity: 2 });
    expect(toothless.status).toBe(201);
    expect(toothless.body.data.total_price).toBe('200.00');
  });

  it('keeps a free quantity for work spanning teeth (a partial denture with covered teeth)', async () => {
    await prisma.toothRecord.updateMany({ where: { dental_chart_id: chartId, tooth_number: { in: [4, 5, 12] } }, data: { status: 'missing' } });
    const res = await addProcedure({ name: 'Partial denture', tooth_number: 5, quantity: 2, dental: { kind: 'removable_partial_denture', material_code: 'acrylic', covered_teeth: [4, 5, 12] } });
    expect(res.status).toBe(201);
    expect(res.body.data.quantity).toBe(2);
    expect(res.body.data.dental.covered_teeth).toEqual([4, 5, 12]);
  });

  it('refuses an edit that raises a toothed row above 1 or puts a tooth on a row above 1', async () => {
    const toothed = await addProcedure({ tooth_number: 19 });
    const raised = await updateProcedure(toothed.body.data.id, { quantity: 2 });
    expect(raised.status).toBe(400);
    expect(raised.body.error).toEqual(perTooth);

    const toothless = await addProcedure({ name: 'Two sealants', quantity: 2 });
    const toothSet = await updateProcedure(toothless.body.data.id, { tooth_number: 3 });
    expect(toothSet.status).toBe(400);
    expect(toothSet.body.error).toEqual(perTooth);
    expect((await prisma.procedure.findUniqueOrThrow({ where: { id: toothless.body.data.id } })).tooth_number).toBeNull();
  });

  it('keeps an older toothed row of quantity 2: an edit of its notes, or one that keeps both, goes through', async () => {
    const created = await addProcedure({ tooth_number: 30 });
    // A row recorded before v1.49 (the API accepted any quantity then).
    await prisma.procedure.update({ where: { id: created.body.data.id }, data: { quantity: 2, total_price: 200 } });

    const notes = await updateProcedure(created.body.data.id, { notes: 'Reviewed' });
    expect(notes.status).toBe(200);
    expect(notes.body.data).toMatchObject({ quantity: 2, total_price: '200.00', notes: 'Reviewed' });

    const kept = await updateProcedure(created.body.data.id, { tooth_number: 30, quantity: 2 });
    expect(kept.status).toBe(200);
    expect(kept.body.data.quantity).toBe(2);

    const lowered = await updateProcedure(created.body.data.id, { quantity: 1 });
    expect(lowered.status).toBe(200);
    expect(lowered.body.data.total_price).toBe('100.00');
  });
});
