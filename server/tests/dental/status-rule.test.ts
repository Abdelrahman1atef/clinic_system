import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider } from '../setup/scheduling';
import { startAudit, waitForAudit, expectNoAudit } from '../setup/audit';

/** Spec 010 amendment B — FR-039 / MVP spec v1.2 §10 rule 8: extraction → missing, implant → implant. */
describe('dental: extraction / implant status rule', () => {
  let ctx: SeededContext;
  let token: string;
  let provider: { id: string; token: string };
  let patientId: string;
  let encounterId: string;
  let chartId: string;

  const addProcedure = (body: Record<string, unknown>, encounter = encounterId) =>
    request(app).post(`/api/v1/encounters/${encounter}/procedures`).set(bearer(provider.token)).send({ name: 'Work', unit_price: '100', ...body });
  const updateProcedure = (id: string, body: Record<string, unknown>) => request(app).put(`/api/v1/procedures/${id}`).set(bearer(provider.token)).send(body);
  const tooth = (number: number, chart = chartId) =>
    prisma.toothRecord.findUniqueOrThrow({ where: { dental_chart_id_tooth_number: { dental_chart_id: chart, tooth_number: number } } });
  const statusAudit = (toothId: string, procedureId: string) => ({ action: 'update' as const, entity_type: 'tooth_record', entity_id: toothId, description: `procedure:${procedureId}` });

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    const seeded = await seedBranchCalendar(ctx);
    patientId = seeded.patient.id;
    provider = await seedProvider(app, ctx, { schedule: false });
    encounterId = (await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: patientId })).body.data.id;
    chartId = (await request(app).get(`/api/v1/patients/${patientId}/dental-chart`).set(bearer(token))).body.data.id;
  });
  afterAll(disconnectDb);

  it('an extraction marks a present tooth missing, audited with before/after, and moves the chart time', async () => {
    const chartBefore = await prisma.dentalChart.findUniqueOrThrow({ where: { id: chartId } });
    const res = await addProcedure({ tooth_number: 2, dental: { kind: 'extraction' } });
    expect(res.status).toBe(201);
    const tooth2 = await tooth(2);
    expect(tooth2.status).toBe('missing');

    const entry = await waitForAudit(statusAudit(tooth2.id, res.body.data.id));
    expect(entry.changes).toEqual({ status: { before: 'present', after: 'missing' } });
    expect(await prisma.auditLog.count({ where: statusAudit(tooth2.id, res.body.data.id) })).toBe(1);
    const chartAfter = await prisma.dentalChart.findUniqueOrThrow({ where: { id: chartId } });
    expect(chartAfter.last_updated_at.getTime()).toBeGreaterThan(chartBefore.last_updated_at.getTime());
  });

  it('an implant turns a missing tooth into an implant', async () => {
    const tooth30 = await tooth(30);
    await request(app).put(`/api/v1/teeth/${tooth30.id}`).set(bearer(token)).send({ status: 'missing' });
    const res = await addProcedure({ tooth_number: 30, dental: { kind: 'implant' } });
    expect((await tooth(30)).status).toBe('implant');
    expect((await waitForAudit(statusAudit(tooth30.id, res.body.data.id))).changes).toEqual({ status: { before: 'missing', after: 'implant' } });
  });

  it('writes nothing when the tooth already has the resulting status', async () => {
    const tooth31 = await tooth(31);
    await request(app).put(`/api/v1/teeth/${tooth31.id}`).set(bearer(token)).send({ status: 'missing' });
    const res = await addProcedure({ tooth_number: 31, dental: { kind: 'extraction' } });
    expect(res.status).toBe(201);
    expect(await expectNoAudit(statusAudit(tooth31.id, res.body.data.id))).toBe(0);
  });

  it('applies to the tooth a procedure moves to or is re-kinded on; the tooth it left is untouched', async () => {
    const created = await addProcedure({ tooth_number: 6, dental: { kind: 'other' } });
    expect((await tooth(6)).status).toBe('present');

    await updateProcedure(created.body.data.id, { tooth_number: 7, dental: { kind: 'extraction' } });
    expect((await tooth(7)).status).toBe('missing');
    expect((await tooth(6)).status).toBe('present');

    const rekinded = await addProcedure({ tooth_number: 12, dental: { kind: 'other' } });
    await updateProcedure(rekinded.body.data.id, { dental: { kind: 'extraction' } });
    expect((await tooth(12)).status).toBe('missing');
  });

  it('never reverts: cancelling or moving an extraction leaves the status as it is', async () => {
    const created = await addProcedure({ tooth_number: 10, dental: { kind: 'extraction' } });
    expect((await tooth(10)).status).toBe('missing');

    await updateProcedure(created.body.data.id, { tooth_number: 11 });
    expect((await tooth(11)).status).toBe('missing');
    expect((await tooth(10)).status).toBe('missing');

    await updateProcedure(created.body.data.id, { status: 'cancelled' });
    expect((await tooth(11)).status).toBe('missing');
  });

  it('does not re-apply after the dentist corrected the status by hand', async () => {
    const created = await addProcedure({ tooth_number: 3, dental: { kind: 'extraction' } });
    const tooth3 = await tooth(3);
    expect(tooth3.status).toBe('missing');
    await request(app).put(`/api/v1/teeth/${tooth3.id}`).set(bearer(token)).send({ status: 'present' });

    await updateProcedure(created.body.data.id, { notes: 'socket healing well' });
    await updateProcedure(created.body.data.id, { dental: { kind: 'extraction', material: 'none' } });
    expect((await tooth(3)).status).toBe('present');
  });

  it('other kinds never change a tooth status', async () => {
    for (const [number, kind] of [[13, 'filling'], [14, 'crown'], [15, 'root_canal'], [18, 'bridge_pontic']] as const) {
      await addProcedure({ tooth_number: number, dental: { kind } });
      expect((await tooth(number)).status).toBe('present');
    }
  });

  it('still applies when the patient became inactive during the open visit (edge case)', async () => {
    const patient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-RULE8-INACT', first_name: 'In', last_name: 'Active', phone: '+966500009300' } });
    const encounter = (await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: patient.id })).body.data.id;
    const chart = (await prisma.dentalChart.findUniqueOrThrow({ where: { patient_id: patient.id } })).id;
    await prisma.patient.update({ where: { id: patient.id }, data: { status: 'inactive' } });

    const res = await addProcedure({ tooth_number: 20, dental: { kind: 'extraction' } }, encounter);
    expect(res.status).toBe(201);
    expect((await prisma.toothProcedure.findUniqueOrThrow({ where: { procedure_id: res.body.data.id } })).kind).toBe('extraction');
    expect((await tooth(20, chart)).status).toBe('missing');
  });
});
