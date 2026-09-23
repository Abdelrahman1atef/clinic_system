import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider } from '../setup/scheduling';
import { msg } from '../setup/i18n';
import { startAudit, waitForAudit } from '../setup/audit';

/** Spec §10 US2 — tooth status updates (SC-005 RBAC). */
describe('dental: teeth', () => {
  let ctx: SeededContext;
  let token: string;
  let provider: { id: string; token: string };
  let toothId: string;
  let chartId: string;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    const seeded = await seedBranchCalendar(ctx);
    provider = await seedProvider(app, ctx, { schedule: false });
    await prisma.user.update({ where: { id: ctx.userId }, data: { is_provider: true } });

    await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: seeded.patient.id });
    const chart = await request(app).get(`/api/v1/patients/${seeded.patient.id}/dental-chart`).set(bearer(token));
    chartId = chart.body.data.id;
    const teeth = await request(app).get(`/api/v1/dental-charts/${chartId}/teeth`).set(bearer(token));
    toothId = teeth.body.data[0].id;
  });
  afterAll(disconnectDb);

  it('updates status and notes, moving the chart\'s last_updated_at', async () => {
    const before = await request(app).get(`/api/v1/patients/${(await prisma.dentalChart.findUniqueOrThrow({ where: { id: chartId } })).patient_id}/dental-chart`).set(bearer(token));
    const res = await request(app).put(`/api/v1/teeth/${toothId}`).set(bearer(token)).send({ status: 'missing', notes: 'Extracted 2020' });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('missing');

    const after = await request(app).get(`/api/v1/patients/${(await prisma.dentalChart.findUniqueOrThrow({ where: { id: chartId } })).patient_id}/dental-chart`).set(bearer(token));
    expect(new Date(after.body.data.last_updated_at).getTime()).toBeGreaterThanOrEqual(new Date(before.body.data.last_updated_at).getTime());

    const log = await waitForAudit({ entity_type: 'tooth_record', entity_id: toothId });
    expect(log.action).toBe('update');
  });

  it('rejects an invalid status and an empty body', async () => {
    const badStatus = await request(app).put(`/api/v1/teeth/${toothId}`).set(bearer(token)).send({ status: 'broken' });
    expect(badStatus.status).toBe(400);

    const empty = await request(app).put(`/api/v1/teeth/${toothId}`).set(bearer(token)).send({});
    expect(empty.status).toBe(400);
  });

  it('rejects an assistant with 403', async () => {
    const assistant = await createUserWithRoles(app, ctx, ['assistant'], 'assistant-teeth@test.clinic');
    const res = await request(app).put(`/api/v1/teeth/${toothId}`).set(bearer(assistant.token)).send({ status: 'present' });
    expect(res.status).toBe(403);
  });

  it('404s a foreign tooth id', async () => {
    const res = await request(app).put(`/api/v1/teeth/00000000-0000-0000-0000-000000000000`).set(bearer(token)).send({ status: 'present' });
    expect(res.status).toBe(404);
    expect(res.body.message).toBe(msg('errors.tooth_not_found'));
  });

  it('409s when the patient is inactive', async () => {
    const chart = await prisma.dentalChart.findUniqueOrThrow({ where: { id: chartId } });
    await prisma.patient.update({ where: { id: chart.patient_id }, data: { status: 'inactive' } });
    const res = await request(app).put(`/api/v1/teeth/${toothId}`).set(bearer(token)).send({ status: 'present' });
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(msg('errors.patient_inactive'));
    await prisma.patient.update({ where: { id: chart.patient_id }, data: { status: 'active' } });
  });
});
