import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, type SeededContext } from '../setup/auth';
import { seedBranchCalendar } from '../setup/scheduling';

/**
 * Clinic tester note 2026-11-05: a listed visit counted every finding and service ever recorded - a removed finding and a cancelled service as well - so a row of
 * Visits could show more than the step bar of the visit itself. The list counts what is live, the way the patient hub's summary does.
 */
describe('the visit list counts live findings and services (tester note 2026-11-05)', () => {
  let ctx: SeededContext;
  let token: string;
  let patientId: string;
  let encounterId: string;

  const listed = async () => {
    const res = await request(app).get(`/api/v1/encounters?patient_id=${patientId}`).set(bearer(token));
    expect(res.status).toBe(200);
    return (res.body.data.items as { id: string; counts: { diagnoses: number; procedures: number } }[]).find((e) => e.id === encounterId)!.counts;
  };
  const finding = (over: Record<string, unknown> = {}) =>
    prisma.diagnosis.create({ data: { encounter_id: encounterId, patient_id: patientId, kind: 'diagnosis', name: 'Caries', ...over } });
  const service = (over: Record<string, unknown> = {}) =>
    prisma.procedure.create({ data: { encounter_id: encounterId, patient_id: patientId, provider_id: ctx.userId, name: 'Filling', unit_price: 100, total_price: 100, ...over } });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    patientId = (await seedBranchCalendar(ctx)).patient.id;
    encounterId = (
      await prisma.encounter.create({ data: { branch_id: ctx.branchId, patient_id: patientId, provider_id: ctx.userId, created_by: ctx.userId, encounter_number: 'ENC-LC', encounter_date: new Date() } })
    ).id;
  });
  afterAll(disconnectDb);

  it('counts a visit without findings or services as 0 and 0', async () => {
    expect(await listed()).toEqual({ diagnoses: 0, procedures: 0 });
  });

  it('counts the live ones, and leaves out a removed finding and a cancelled service', async () => {
    await finding();
    await finding({ name: 'Gingivitis' });
    await finding({ name: 'Removed by mistake', deleted_at: new Date() });
    await service();
    await service({ name: 'Cleaning' });
    await service({ name: 'Cancelled', status: 'cancelled' });
    expect(await listed()).toEqual({ diagnoses: 2, procedures: 2 });
  });

  it('follows a removal and a cancellation made afterwards', async () => {
    const removed = await finding({ name: 'Another' });
    const cancelled = await service({ name: 'Another service' });
    expect(await listed()).toEqual({ diagnoses: 3, procedures: 3 });
    await prisma.diagnosis.update({ where: { id: removed.id }, data: { deleted_at: new Date() } });
    await prisma.procedure.update({ where: { id: cancelled.id }, data: { status: 'cancelled' } });
    expect(await listed()).toEqual({ diagnoses: 2, procedures: 2 });
  });

  it('is the same figure as the visit\'s own detail (what the step bar counts)', async () => {
    const detail = await request(app).get(`/api/v1/encounters/${encounterId}`).set(bearer(token));
    expect(detail.status).toBe(200);
    const counts = await listed();
    expect(counts.diagnoses).toBe((detail.body.data.diagnoses as unknown[]).length);
    expect(counts.procedures).toBe((detail.body.data.procedures as { status: string }[]).filter((p) => p.status !== 'cancelled').length);
  });
});
