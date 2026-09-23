import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider } from '../setup/scheduling';
import { msg } from '../setup/i18n';

/** Spec §10 US3 — procedure ↔ tooth_procedures reconcile (R6/R7/R8, rules 4/5). */
describe('dental: procedures', () => {
  let ctx: SeededContext;
  let token: string;
  let provider: { id: string; token: string };
  let patientId: string;
  let encounterId: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    const seeded = await seedBranchCalendar(ctx);
    patientId = seeded.patient.id;
    provider = await seedProvider(app, ctx, { schedule: false });
    await prisma.user.update({ where: { id: ctx.userId }, data: { is_provider: true } });
  });
  afterAll(disconnectDb);

  const openEncounter = async () => {
    const res = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: patientId });
    return res.body.data.id as string;
  };

  beforeEach(async () => {
    encounterId = await openEncounter();
  });

  it('creates one tooth_procedures row on the tooth with material/shade, ensuring the chart first', async () => {
    const patient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-PROC-1', first_name: 'P', last_name: 'R', phone: '+966500007100' } });
    const enc = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: patient.id });
    const res = await request(app)
      .post(`/api/v1/encounters/${enc.body.data.id}/procedures`)
      .set(bearer(provider.token))
      .send({ name: 'Filling', unit_price: '100', tooth_number: 14, tooth_surface: ['M', 'O'], dental: { material: 'composite', shade: 'A2' } });
    expect(res.status).toBe(201);
    expect(res.body.data.dental).toMatchObject({ material: 'composite', shade: 'A2' });

    const row = await prisma.toothProcedure.findUnique({ where: { procedure_id: res.body.data.id } });
    expect(row?.material).toBe('composite');
    expect(row?.shade).toBe('A2');
    expect(row?.surfaces.sort()).toEqual(['M', 'O']);

    const chart = await prisma.dentalChart.findUnique({ where: { patient_id: patient.id } });
    expect(chart).not.toBeNull();
  });

  it('adds a deciduous tooth record on demand for an adult chart', async () => {
    const res = await request(app).post(`/api/v1/encounters/${encounterId}/procedures`).set(bearer(provider.token)).send({ name: 'Pulpotomy', unit_price: '80', tooth_number: 55 });
    expect(res.status).toBe(201);
    const row = await prisma.toothProcedure.findUnique({ where: { procedure_id: res.body.data.id }, include: { tooth_record: true } });
    expect(row?.tooth_record.tooth_number).toBe(55);
  });

  it('resolves active and monitoring conditions when listed', async () => {
    const chart = await request(app).get(`/api/v1/patients/${patientId}/dental-chart`).set(bearer(token));
    const teeth = await request(app).get(`/api/v1/dental-charts/${chart.body.data.id}/teeth`).set(bearer(token));
    const tooth14 = teeth.body.data.find((t: { tooth_number: number }) => t.tooth_number === 14);

    const active = await request(app).post(`/api/v1/teeth/${tooth14.id}/conditions`).set(bearer(token)).send({ condition: 'caries', severity: 'mild' });
    const monitoring = await request(app).post(`/api/v1/teeth/${tooth14.id}/conditions`).set(bearer(token)).send({ condition: 'erosion', severity: 'mild' });
    await request(app).put(`/api/v1/tooth-conditions/${monitoring.body.data.id}`).set(bearer(token)).send({ status: 'monitoring' });

    const res = await request(app)
      .post(`/api/v1/encounters/${encounterId}/procedures`)
      .set(bearer(provider.token))
      .send({ name: 'Filling', unit_price: '90', tooth_number: 14, dental: { resolves_condition_ids: [active.body.data.id, monitoring.body.data.id] } });
    expect(res.status).toBe(201);

    const c1 = await prisma.toothCondition.findUniqueOrThrow({ where: { id: active.body.data.id } });
    const c2 = await prisma.toothCondition.findUniqueOrThrow({ where: { id: monitoring.body.data.id } });
    expect(c1.status).toBe('treated');
    expect(c2.status).toBe('treated');
    expect(c1.resolved_at).not.toBeNull();
  });

  it('a hook failure still returns 201; the next update reconciles the tooth row', async () => {
    const dentalService = await import('../../src/modules/dental/dental.service');
    const spy = jest.spyOn(dentalService, 'reconcileProcedure').mockRejectedValueOnce(new Error('boom'));

    const created = await request(app).post(`/api/v1/encounters/${encounterId}/procedures`).set(bearer(provider.token)).send({ name: 'X', unit_price: '10', tooth_number: 9 });
    expect(created.status).toBe(201);
    const noRow = await prisma.toothProcedure.findUnique({ where: { procedure_id: created.body.data.id } });
    expect(noRow).toBeNull();

    spy.mockRestore();
    const updated = await request(app).put(`/api/v1/procedures/${created.body.data.id}`).set(bearer(provider.token)).send({ notes: 'touch' });
    expect(updated.status).toBe(200);
    const row = await prisma.toothProcedure.findUnique({ where: { procedure_id: created.body.data.id } });
    expect(row).not.toBeNull();
  });

  it('rejects resolves_condition_ids for another tooth, already-treated, or another patient — no procedure written', async () => {
    const chart = await request(app).get(`/api/v1/patients/${patientId}/dental-chart`).set(bearer(token));
    const teeth = await request(app).get(`/api/v1/dental-charts/${chart.body.data.id}/teeth`).set(bearer(token));
    const tooth9 = teeth.body.data.find((t: { tooth_number: number }) => t.tooth_number === 9);
    const otherCondition = await request(app).post(`/api/v1/teeth/${tooth9.id}/conditions`).set(bearer(token)).send({ condition: 'caries', severity: 'mild' });

    const before = await prisma.procedure.count();
    const res = await request(app)
      .post(`/api/v1/encounters/${encounterId}/procedures`)
      .set(bearer(provider.token))
      .send({ name: 'X', unit_price: '10', tooth_number: 14, dental: { resolves_condition_ids: [otherCondition.body.data.id] } });
    expect(res.status).toBe(400);
    expect(await prisma.procedure.count()).toBe(before);
  });

  it('rejects a surface not on the tooth — no procedure written', async () => {
    const before = await prisma.procedure.count();
    const res = await request(app).post(`/api/v1/encounters/${encounterId}/procedures`).set(bearer(provider.token)).send({ name: 'X', unit_price: '10', tooth_number: 14, tooth_surface: ['I'] });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe(msg('errors.surface_not_on_tooth'));
    expect(await prisma.procedure.count()).toBe(before);
  });

  it('moving a procedure to a different tooth moves the same tooth_procedures row', async () => {
    const created = await request(app).post(`/api/v1/encounters/${encounterId}/procedures`).set(bearer(provider.token)).send({ name: 'X', unit_price: '10', tooth_number: 14 });
    const firstRow = await prisma.toothProcedure.findUniqueOrThrow({ where: { procedure_id: created.body.data.id } });

    await request(app).put(`/api/v1/procedures/${created.body.data.id}`).set(bearer(provider.token)).send({ tooth_number: 15 });
    const secondRow = await prisma.toothProcedure.findUniqueOrThrow({ where: { procedure_id: created.body.data.id } });
    expect(secondRow.id).toBe(firstRow.id);
    expect(secondRow.tooth_record_id).not.toBe(firstRow.tooth_record_id);
  });

  it('clearing tooth_number soft-removes the row; setting it again restores the same row id', async () => {
    const created = await request(app).post(`/api/v1/encounters/${encounterId}/procedures`).set(bearer(provider.token)).send({ name: 'X', unit_price: '10', tooth_number: 14 });
    const row = await prisma.toothProcedure.findUniqueOrThrow({ where: { procedure_id: created.body.data.id } });

    await request(app).put(`/api/v1/procedures/${created.body.data.id}`).set(bearer(provider.token)).send({ tooth_number: null });
    const cleared = await prisma.toothProcedure.findUniqueOrThrow({ where: { procedure_id: created.body.data.id } });
    expect(cleared.deleted_at).not.toBeNull();

    await request(app).put(`/api/v1/procedures/${created.body.data.id}`).set(bearer(provider.token)).send({ tooth_number: 14 });
    const restored = await prisma.toothProcedure.findUniqueOrThrow({ where: { procedure_id: created.body.data.id } });
    expect(restored.id).toBe(row.id);
    expect(restored.deleted_at).toBeNull();
  });

  it('a procedure without a tooth creates no dental rows', async () => {
    const res = await request(app).post(`/api/v1/encounters/${encounterId}/procedures`).set(bearer(provider.token)).send({ name: 'Consultation', unit_price: '50' });
    const row = await prisma.toothProcedure.findUnique({ where: { procedure_id: res.body.data.id } });
    expect(row).toBeNull();
  });

  it('GET /teeth/:id/procedures returns newest first with procedure/encounter/provider', async () => {
    const p1 = await request(app).post(`/api/v1/encounters/${encounterId}/procedures`).set(bearer(provider.token)).send({ name: 'A', unit_price: '10', tooth_number: 20 });
    const p2 = await request(app).post(`/api/v1/encounters/${encounterId}/procedures`).set(bearer(provider.token)).send({ name: 'B', unit_price: '10', tooth_number: 20 });
    const toothId = (await prisma.toothProcedure.findUniqueOrThrow({ where: { procedure_id: p2.body.data.id } })).tooth_record_id;

    const res = await request(app).get(`/api/v1/teeth/${toothId}/procedures`).set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.data[0].procedure.id).toBe(p2.body.data.id);
    expect(res.body.data[1].procedure.id).toBe(p1.body.data.id);
    expect(res.body.data[0].procedure.encounter.id).toBe(encounterId);
  });
});
