import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider } from '../setup/scheduling';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { resolveRoute } from '../../src/modules/audit/audit.constants';

type ToothRow = { id: string; tooth_number: number };

/** Spec §10 rule 9 (v1.2) — POST /dental-charts/:id/conditions/bulk (010 amendment A, FR-030, SC-009). */
describe('dental: bulk conditions', () => {
  let ctx: SeededContext;
  let token: string;
  let provider: { id: string; token: string };
  let patientId: string;
  let chartId: string;
  let teeth: ToothRow[];
  let otherChartTooth: ToothRow;

  const idsOf = (...numbers: number[]) => numbers.map((n) => teeth.find((t) => t.tooth_number === n)!.id);
  const bulk = (body: Record<string, unknown>, chart = chartId) =>
    request(app).post(`/api/v1/dental-charts/${chart}/conditions/bulk`).set(bearer(token)).set('User-Agent', 'jest-bulk/1.0').send(body);
  const conditionCount = () => prisma.toothCondition.count({ where: { tooth_record: { dental_chart_id: chartId } } });

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    const seeded = await seedBranchCalendar(ctx);
    patientId = seeded.patient.id;
    provider = await seedProvider(app, ctx, { schedule: false });

    await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: patientId });
    chartId = (await request(app).get(`/api/v1/patients/${patientId}/dental-chart`).set(bearer(token))).body.data.id;
    teeth = (await request(app).get(`/api/v1/dental-charts/${chartId}/teeth`).set(bearer(token))).body.data;

    const other = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-BULK-OTHER', first_name: 'O', last_name: 'B', phone: '+966500008200' } });
    await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: other.id });
    const otherChart = (await request(app).get(`/api/v1/patients/${other.id}/dental-chart`).set(bearer(token))).body.data.id;
    otherChartTooth = (await request(app).get(`/api/v1/dental-charts/${otherChart}/teeth`).set(bearer(token))).body.data[0];
  });
  afterAll(disconnectDb);

  it('adds one active whole-tooth condition per tooth, linked to the open encounter, and moves the chart time', async () => {
    const encounter = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: patientId });
    const before = await prisma.dentalChart.findUniqueOrThrow({ where: { id: chartId } });

    const res = await bulk({ tooth_ids: idsOf(24, 22, 23), condition: 'calculus', severity: 'mild', description: 'Lower anterior', encounter_id: encounter.body.data.id });

    expect(res.status).toBe(201);
    expect(res.body.message).toBe(msg('messages.conditions_added'));
    const items = res.body.data.items as { tooth_record_id: string; condition: string; status: string; surfaces: string[]; encounter_id: string; description: string }[];
    expect(items.map((c) => c.tooth_record_id)).toEqual(idsOf(22, 23, 24));
    for (const c of items) {
      expect(c).toMatchObject({ condition: 'calculus', status: 'active', surfaces: [], encounter_id: encounter.body.data.id, description: 'Lower anterior' });
    }
    const after = await prisma.dentalChart.findUniqueOrThrow({ where: { id: chartId } });
    expect(after.last_updated_at.getTime()).toBeGreaterThan(before.last_updated_at.getTime());
  });

  it('records exactly one audit entry per created condition, and the middleware skips the route', async () => {
    const res = await bulk({ tooth_ids: idsOf(6, 7), condition: 'attrition', severity: 'moderate' });
    expect(res.status).toBe(201);
    for (const c of res.body.data.items as { id: string }[]) {
      const entry = await waitForAudit({ action: 'create', entity_type: 'tooth_condition', entity_id: c.id });
      expect(entry.user_agent).toBe('jest-bulk/1.0');
      expect(entry.description).toBe(`bulk:${chartId}`);
      expect(await prisma.auditLog.count({ where: { entity_id: c.id } })).toBe(1);
    }
    expect(resolveRoute('POST', `/api/v1/dental-charts/${chartId}/conditions/bulk`)).toBeNull();
  });

  it('collapses duplicate tooth ids', async () => {
    const [id] = idsOf(8);
    const res = await bulk({ tooth_ids: [id, id, id], condition: 'discoloration', severity: 'mild' });
    expect(res.status).toBe(201);
    expect(res.body.data.items).toHaveLength(1);
  });

  it('accepts the v1.2 condition types (FR-031)', async () => {
    const res = await bulk({ tooth_ids: idsOf(2), condition: 'retained_root', severity: 'severe' });
    expect(res.status).toBe(201);
  });

  it('rejects an empty list, more than 52 ids, non-uuids and a missing type with field errors', async () => {
    const empty = await bulk({ tooth_ids: [], condition: 'caries', severity: 'mild' });
    expect(empty.status).toBe(400);
    expect(empty.body.error.map((e: { field: string }) => e.field)).toContain('tooth_ids');

    const tooMany = await bulk({ tooth_ids: Array.from({ length: 53 }, () => idsOf(3)[0]), condition: 'caries', severity: 'mild' });
    expect(tooMany.status).toBe(400);
    expect(tooMany.body.error.map((e: { field: string }) => e.field)).toContain('tooth_ids');

    const notUuid = await bulk({ tooth_ids: ['nope'], condition: 'caries', severity: 'mild' });
    expect(notUuid.status).toBe(400);

    const noType = await bulk({ tooth_ids: idsOf(3), severity: 'mild' });
    expect(noType.status).toBe(400);
    expect(noType.body.error.map((e: { field: string }) => e.field)).toContain('condition');
  });

  it('refuses the whole request when one tooth belongs to another chart — nothing is written (SC-009)', async () => {
    const before = await conditionCount();
    const otherBefore = await prisma.toothCondition.count({ where: { tooth_record_id: otherChartTooth.id } });

    const res = await bulk({ tooth_ids: [...idsOf(3, 14), otherChartTooth.id], condition: 'caries', severity: 'mild' });

    expect(res.status).toBe(404);
    expect(res.body.message).toBe(msg('errors.tooth_not_found'));
    expect(await conditionCount()).toBe(before);
    expect(await prisma.toothCondition.count({ where: { tooth_record_id: otherChartTooth.id } })).toBe(otherBefore);
  });

  it('404s a chart of a foreign organisation', async () => {
    const foreignOrg = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Foreign Bulk Clinic' } });
    const foreignBranch = await prisma.branch.create({ data: { organization_id: foreignOrg.id, name: 'Main', code: 'MAIN', is_main: true } });
    const foreignPatient = await prisma.patient.create({ data: { branch_id: foreignBranch.id, patient_number: 'P-FOREIGN-BULK', first_name: 'F', last_name: 'B', phone: '+966500008300' } });
    const foreignChart = await prisma.dentalChart.create({ data: { patient_id: foreignPatient.id, chart_type: 'adult' } });

    const res = await bulk({ tooth_ids: idsOf(3), condition: 'caries', severity: 'mild' }, foreignChart.id);
    expect(res.status).toBe(404);
    expect(res.body.message).toBe(msg('errors.dental_chart_not_found'));
  });

  it('refuses an encounter that is not in progress for this patient — nothing is written', async () => {
    const before = await conditionCount();
    const other = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-BULK-ENC', first_name: 'E', last_name: 'B', phone: '+966500008400' } });
    const otherEncounter = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: other.id });

    const res = await bulk({ tooth_ids: idsOf(3, 14), condition: 'caries', severity: 'mild', encounter_id: otherEncounter.body.data.id });

    expect(res.status).toBe(400);
    expect(res.body.message).toBe(msg('errors.encounter_not_linkable'));
    expect(await conditionCount()).toBe(before);
  });

  it('409s when the patient is inactive', async () => {
    await prisma.patient.update({ where: { id: patientId }, data: { status: 'inactive' } });
    const res = await bulk({ tooth_ids: idsOf(3), condition: 'caries', severity: 'mild' });
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(msg('errors.patient_inactive'));
    await prisma.patient.update({ where: { id: patientId }, data: { status: 'active' } });
  });
});
