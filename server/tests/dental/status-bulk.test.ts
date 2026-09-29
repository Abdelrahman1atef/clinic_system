import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider } from '../setup/scheduling';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { resolveRoute } from '../../src/modules/audit/audit.constants';

type ToothRow = { id: string; tooth_number: number; status: string };

/** 015 R12 — POST /dental-charts/:id/teeth/status/bulk (S010-2b, FR-009). */
describe('dental: bulk tooth status', () => {
  let ctx: SeededContext;
  let token: string;
  let patientId: string;
  let chartId: string;
  let teeth: ToothRow[];
  let otherChartTooth: ToothRow;

  const idsOf = (...numbers: number[]) => numbers.map((n) => teeth.find((t) => t.tooth_number === n)!.id);
  const bulk = (body: Record<string, unknown>, chart = chartId) =>
    request(app).post(`/api/v1/dental-charts/${chart}/teeth/status/bulk`).set(bearer(token)).set('User-Agent', 'jest-status/1.0').send(body);
  const statusOf = async (id: string) => (await prisma.toothRecord.findUniqueOrThrow({ where: { id } })).status;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    const seeded = await seedBranchCalendar(ctx);
    patientId = seeded.patient.id;
    const provider = await seedProvider(app, ctx, { schedule: false });

    await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: patientId });
    chartId = (await request(app).get(`/api/v1/patients/${patientId}/dental-chart`).set(bearer(token))).body.data.id;
    teeth = (await request(app).get(`/api/v1/dental-charts/${chartId}/teeth`).set(bearer(token))).body.data;

    const other = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-STATUS-OTHER', first_name: 'O', last_name: 'S', phone: '+966500008500' } });
    await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: other.id });
    const otherChart = (await request(app).get(`/api/v1/patients/${other.id}/dental-chart`).set(bearer(token))).body.data.id;
    otherChartTooth = (await request(app).get(`/api/v1/dental-charts/${otherChart}/teeth`).set(bearer(token))).body.data[0];
  });
  afterAll(disconnectDb);

  it('sets four teeth to missing and records one audit entry per tooth', async () => {
    const ids = idsOf(1, 2, 3, 4);
    const res = await bulk({ tooth_ids: ids, status: 'missing' });

    expect(res.status).toBe(200);
    expect(res.body.message).toBe(msg('messages.teeth_status_updated'));
    expect(res.body.data.unchanged).toBe(0);
    expect(res.body.data.updated.map((t: { id: string }) => t.id)).toEqual(ids);
    for (const id of ids) {
      expect(await statusOf(id)).toBe('missing');
      const entry = await waitForAudit({ action: 'update', entity_type: 'tooth_record', entity_id: id });
      expect(entry.description).toBe(`bulk:${chartId}`);
      expect(entry.user_agent).toBe('jest-status/1.0');
      expect(entry.changes).toEqual({ status: { before: 'present', after: 'missing' } });
      expect(await prisma.auditLog.count({ where: { entity_id: id } })).toBe(1);
    }
    expect(resolveRoute('POST', `/api/v1/dental-charts/${chartId}/teeth/status/bulk`)).toBeNull();
  });

  it('skips teeth already at that status: unchanged count, entries only for the changed ones', async () => {
    const ids = idsOf(5, 6, 7, 8);
    await prisma.toothRecord.update({ where: { id: ids[0] }, data: { status: 'implant' } });

    const res = await bulk({ tooth_ids: ids, status: 'implant' });

    expect(res.status).toBe(200);
    expect(res.body.data.unchanged).toBe(1);
    expect(res.body.data.updated).toHaveLength(3);
    expect(await prisma.auditLog.count({ where: { entity_id: ids[0], entity_type: 'tooth_record' } })).toBe(0);
    for (const id of ids.slice(1)) await waitForAudit({ action: 'update', entity_type: 'tooth_record', entity_id: id });
  });

  it('refuses the whole request when one tooth belongs to another chart, nothing changes', async () => {
    const ids = idsOf(9, 10);
    const res = await bulk({ tooth_ids: [...ids, otherChartTooth.id], status: 'impacted' });

    expect(res.status).toBe(404);
    expect(res.body.message).toBe(msg('errors.tooth_not_found'));
    for (const id of ids) expect(await statusOf(id)).toBe('present');
    expect(await statusOf(otherChartTooth.id)).toBe('present');
  });

  it('409s when the patient is inactive', async () => {
    await prisma.patient.update({ where: { id: patientId }, data: { status: 'inactive' } });
    const res = await bulk({ tooth_ids: idsOf(11), status: 'missing' });
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(msg('errors.patient_inactive'));
    expect(await statusOf(idsOf(11)[0])).toBe('present');
    await prisma.patient.update({ where: { id: patientId }, data: { status: 'active' } });
  });

  it('rejects an empty list, a missing or unknown status and more than 52 ids', async () => {
    const empty = await bulk({ tooth_ids: [], status: 'missing' });
    expect(empty.status).toBe(400);
    expect(empty.body.error.map((e: { field: string }) => e.field)).toContain('tooth_ids');

    const noStatus = await bulk({ tooth_ids: idsOf(11) });
    expect(noStatus.status).toBe(400);
    expect(noStatus.body.error.map((e: { field: string }) => e.field)).toContain('status');

    const bad = await bulk({ tooth_ids: idsOf(11), status: 'gone' });
    expect(bad.status).toBe(400);

    const tooMany = await bulk({ tooth_ids: Array.from({ length: 53 }, () => idsOf(11)[0]), status: 'missing' });
    expect(tooMany.status).toBe(400);
  });
});
