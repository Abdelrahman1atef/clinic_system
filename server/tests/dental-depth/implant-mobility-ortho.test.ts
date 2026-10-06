import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { saveTooth, seedPerioContext, startExam, type PerioContext } from '../perio/fixtures';

type Latest = { value: number; source: 'chart' | 'perio'; at: string; by?: { id: string; name: string } | null; exam_id?: string; exam_date?: string } | null;
type ToothRow = {
  id: string; tooth_number: number; status: string; mobility: number | null; mobility_recorded_at: string | null; mobility_recorded_by: string | null;
  ortho_appliance: string | null; ortho_drift: string | null; ortho_vertical: string | null; ortho_rotated: boolean; mobility_latest: Latest;
  conditions: { condition: string; severity: string }[];
};
type Change = { before: unknown; after: unknown };

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/**
 * 021 US7 (FR-045–FR-047, MVP v1.16 §10 rules 16–19, research R15): peri-implant conditions belong to implants; mobility
 * 0–3 is recorded on the chart outside a perio exam, with when and by whom, and the chart shows the newer of its own value
 * and the last completed perio exam's (read through the perio module's tooth-reading source); orthodontic markers are set
 * on the tooth and audited like its status.
 */
describe('dental depth: implants, mobility and orthodontics', () => {
  let ctx: PerioContext;
  let chartId: string;

  const record = (n: number) => prisma.toothRecord.findUniqueOrThrow({ where: { dental_chart_id_tooth_number: { dental_chart_id: chartId, tooth_number: n } } });
  const putTooth = async (n: number, body: Record<string, unknown>, token = ctx.ownerToken) =>
    request(app).put(`/api/v1/teeth/${(await record(n)).id}`).set(bearer(token)).send(body);
  const listTeeth = async (token = ctx.ownerToken): Promise<ToothRow[]> => (await request(app).get(`/api/v1/dental-charts/${chartId}/teeth`).set(bearer(token))).body.data;
  const toothOf = async (n: number, token?: string) => (await listTeeth(token)).find((t) => t.tooth_number === n)!;
  const addCondition = async (n: number, body: Record<string, unknown>) =>
    request(app).post(`/api/v1/teeth/${(await record(n)).id}/conditions`).set(bearer(ctx.ownerToken)).send(body);
  const refusal = (key: string, field: string) => ({ field, message: msg(key) });
  const completeExam = (id: string) => request(app).post(`/api/v1/perio-exams/${id}/complete`).set(bearer(ctx.doctorToken));

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedPerioContext(app);
    chartId = (await request(app).post(`/api/v1/patients/${ctx.patientId}/dental-chart`).set(bearer(ctx.ownerToken)).send({ chart_type: 'adult' })).body.data.id;
  });
  afterAll(disconnectDb);

  describe('peri-implant conditions (rule 16, FR-045)', () => {
    it('records mucositis and peri-implantitis with its severity on an implant', async () => {
      expect((await putTooth(30, { status: 'implant' })).status).toBe(200);
      const implantitis = await addCondition(30, { condition: 'peri_implantitis', severity: 'moderate' });
      expect(implantitis.status).toBe(201);
      expect(implantitis.body.data).toMatchObject({ condition: 'peri_implantitis', severity: 'moderate', warnings: [] });
      expect((await addCondition(30, { condition: 'peri_implant_mucositis', severity: 'mild' })).status).toBe(201);

      const listed = (await toothOf(30)).conditions.map((c) => [c.condition, c.severity]);
      expect(listed).toEqual(expect.arrayContaining([['peri_implantitis', 'moderate'], ['peri_implant_mucositis', 'mild']]));
    });

    it('refuses them on a natural tooth, one at a time and in bulk, and stores nothing', async () => {
      const natural = await addCondition(19, { condition: 'peri_implantitis', severity: 'severe' });
      expect(natural.status).toBe(422);
      expect(natural.body.error).toEqual([refusal('dental.peri_implant_requires_implant', 'condition')]);
      expect((await addCondition(19, { condition: 'peri_implant_mucositis', severity: 'mild' })).status).toBe(422);

      const before = await prisma.toothCondition.count({ where: { condition: { in: ['peri_implant_mucositis', 'peri_implantitis'] } } });
      const bulk = await request(app)
        .post(`/api/v1/dental-charts/${chartId}/conditions/bulk`)
        .set(bearer(ctx.ownerToken))
        .send({ tooth_ids: [(await record(30)).id, (await record(19)).id], condition: 'peri_implant_mucositis', severity: 'mild' });
      expect(bulk.status).toBe(422);
      expect(bulk.body.error).toEqual([refusal('dental.peri_implant_requires_implant', 'condition')]);
      expect(await prisma.toothCondition.count({ where: { condition: { in: ['peri_implant_mucositis', 'peri_implantitis'] } } })).toBe(before);
    });

    it('takes the disease severity as mild, moderate or severe — nothing else, never left out', async () => {
      expect((await addCondition(30, { condition: 'peri_implantitis' })).status).toBe(400);
      expect((await addCondition(30, { condition: 'peri_implantitis', severity: 'extreme' })).status).toBe(400);
    });
  });

  describe('mobility on the chart (rule 17, FR-046)', () => {
    it('records 0–3 with when and by whom, and lists it as the latest value from the chart', async () => {
      const res = await putTooth(3, { mobility: 2 });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ mobility: 2, mobility_recorded_by: ctx.userId, warnings: [] });
      expect(Date.now() - new Date(res.body.data.mobility_recorded_at).getTime()).toBeLessThan(60_000);

      const tooth = await toothOf(3);
      expect(tooth).toMatchObject({ mobility: 2, mobility_recorded_by: ctx.userId });
      expect(tooth.mobility_latest).toMatchObject({ value: 2, source: 'chart', at: res.body.data.mobility_recorded_at, by: { id: ctx.userId } });

      const zero = await putTooth(3, { mobility: 0 });
      expect(zero.body.data.mobility).toBe(0);
      expect((await toothOf(3)).mobility_latest).toMatchObject({ value: 0, source: 'chart' });
    });

    it('audits the value like the status and lists it in the tooth history', async () => {
      const tooth = await record(5);
      await putTooth(5, { mobility: 1 });
      const entry = await waitForAudit({ entity_type: 'tooth_record', entity_id: tooth.id, action: 'update' });
      expect((entry.changes as Record<string, Change>).mobility).toEqual({ before: null, after: 1 });
      expect((entry.changes as Record<string, Change>).mobility_recorded_by).toEqual({ before: null, after: ctx.userId });

      const history = await request(app).get(`/api/v1/patients/${ctx.patientId}/teeth/5/history?kinds=status`).set(bearer(ctx.ownerToken));
      expect(history.status).toBe(200);
      const changes = history.body.data.entries.map((e: { data: { changes: Record<string, Change> } }) => e.data.changes);
      expect(changes).toContainEqual({ mobility: { before: null, after: 1 } });
    });

    it('refuses mobility on a missing tooth, and a value outside 0–3', async () => {
      await putTooth(1, { status: 'missing' });
      const missing = await putTooth(1, { mobility: 1 });
      expect(missing.status).toBe(422);
      expect(missing.body.error).toEqual([refusal('dental.mobility_on_missing', 'mobility')]);

      const together = await putTooth(2, { status: 'missing', mobility: 1 });
      expect(together.status).toBe(422);
      expect((await record(2)).status).toBe('present');

      const four = await putTooth(3, { mobility: 4 });
      expect(four.status).toBe(422);
      expect(four.body.error).toEqual([refusal('dental.mobility_invalid', 'mobility')]);
      expect((await putTooth(3, { mobility: 'two' })).status).toBe(400);
      expect((await putTooth(3, { mobility: 1.5 })).status).toBe(400);
      expect((await record(3)).mobility).toBe(0);
    });

    it('warns — and saves — mobility 3 on an implant (rule 19)', async () => {
      const three = await putTooth(30, { mobility: 3 });
      expect(three.status).toBe(200);
      expect(three.body.data).toMatchObject({ mobility: 3, warnings: ['dental.warn_implant_mobility'] });
      expect((await putTooth(30, { mobility: 2 })).body.data.warnings).toEqual([]);
    });

    it('clears the value, its time and recorder with null, and when the tooth becomes missing', async () => {
      const cleared = await putTooth(3, { mobility: null });
      expect(cleared.body.data).toMatchObject({ mobility: null, mobility_recorded_at: null, mobility_recorded_by: null });
      expect((await toothOf(3)).mobility_latest).toBeNull();

      const tooth = await record(6);
      await putTooth(6, { mobility: 2 });
      const extracted = await putTooth(6, { status: 'missing' });
      expect(extracted.body.data).toMatchObject({ status: 'missing', mobility: null, mobility_recorded_at: null });
      const entry = await waitForAudit({ entity_type: 'tooth_record', entity_id: tooth.id, action: 'update', changes: { path: ['status', 'after'], equals: 'missing' } });
      expect((entry.changes as Record<string, Change>).mobility).toEqual({ before: 2, after: null });

      await putTooth(7, { mobility: 1 });
      const bulk = await request(app).post(`/api/v1/dental-charts/${chartId}/teeth/status/bulk`).set(bearer(ctx.ownerToken)).send({ tooth_ids: [(await record(7)).id], status: 'missing' });
      expect(bulk.status).toBe(200);
      expect(await record(7)).toMatchObject({ status: 'missing', mobility: null, mobility_recorded_by: null });
    });
  });

  describe('latest mobility: the chart or the last completed perio exam (research R15, scenario 2)', () => {
    let examId: string;

    beforeAll(async () => {
      // Recorded on the chart before the exam: the exam's later value wins.
      await putTooth(19, { mobility: 1 });
      examId = (await startExam(app, ctx)).body.data.id;
      expect((await saveTooth(app, ctx.doctorToken, examId, 3, { mobility: 1 })).status).toBe(200);
      await saveTooth(app, ctx.doctorToken, examId, 14, { mobility: 3 });
      await saveTooth(app, ctx.doctorToken, examId, 19, { mobility: 2 });
    });

    it('ignores a draft exam', async () => {
      expect((await toothOf(14)).mobility_latest).toBeNull();
      expect((await toothOf(19)).mobility_latest).toMatchObject({ value: 1, source: 'chart' });
    });

    it('shows the completed exam value with its exam, unless the chart recorded one since', async () => {
      expect((await completeExam(examId)).status).toBe(200);
      const exam = await prisma.perioExam.findUniqueOrThrow({ where: { id: examId } });

      expect((await toothOf(14)).mobility_latest).toMatchObject({ value: 3, source: 'perio', exam_id: examId, exam_date: isoDay(exam.exam_date) });
      expect((await toothOf(19)).mobility_latest).toMatchObject({ value: 2, source: 'perio', exam_id: examId });

      // A completed exam recorded mobility 1; a later chart entry of 2 is what the chart shows.
      expect((await toothOf(3)).mobility_latest).toMatchObject({ value: 1, source: 'perio' });
      const later = await putTooth(3, { mobility: 2 });
      expect(later.body.data.mobility_latest).toMatchObject({ value: 2, source: 'chart' });
      expect((await toothOf(3)).mobility_latest).toMatchObject({ value: 2, source: 'chart', at: later.body.data.mobility_recorded_at });
    });

    it('reads the last completed exam only: an older exam does not fill a tooth the last one left ungraded', async () => {
      await prisma.toothRecord.update({ where: { id: (await record(20)).id }, data: { mobility: 1, mobility_recorded_at: daysAgo(30), mobility_recorded_by: ctx.userId } });
      const old = (await startExam(app, ctx, ctx.patientId, { exam_date: isoDay(daysAgo(60)) })).body.data.id;
      await saveTooth(app, ctx.doctorToken, old, 20, { mobility: 2 });
      await saveTooth(app, ctx.doctorToken, old, 21, { mobility: 2 });
      await completeExam(old);
      // Today's exam stays the last one (by exam date) and graded neither tooth: the chart's value stands, or nothing.
      expect((await toothOf(20)).mobility_latest).toMatchObject({ value: 1, source: 'chart' });
      expect((await toothOf(21)).mobility_latest).toBeNull();
      expect((await toothOf(14)).mobility_latest).toMatchObject({ value: 3, source: 'perio', exam_id: examId });
    });

    it('dates a back-dated exam by its exam day, so a chart value recorded after that day wins', async () => {
      const otherChart = (await request(app).post(`/api/v1/patients/${ctx.otherPatientId}/dental-chart`).set(bearer(ctx.ownerToken)).send({ chart_type: 'adult' })).body.data.id;
      const otherTooth = (n: number) => prisma.toothRecord.findUniqueOrThrow({ where: { dental_chart_id_tooth_number: { dental_chart_id: otherChart, tooth_number: n } } });
      await prisma.toothRecord.update({ where: { id: (await otherTooth(20)).id }, data: { mobility: 1, mobility_recorded_at: daysAgo(30), mobility_recorded_by: ctx.userId } });
      await prisma.toothRecord.update({ where: { id: (await otherTooth(21)).id }, data: { mobility: 1, mobility_recorded_at: daysAgo(90), mobility_recorded_by: ctx.userId } });
      // Measured 60 days ago, completed (entered) today.
      const old = (await startExam(app, ctx, ctx.otherPatientId, { exam_date: isoDay(daysAgo(60)) })).body.data.id;
      await saveTooth(app, ctx.doctorToken, old, 20, { mobility: 2 });
      await saveTooth(app, ctx.doctorToken, old, 21, { mobility: 2 });
      expect((await completeExam(old)).status).toBe(200);

      const teeth: ToothRow[] = (await request(app).get(`/api/v1/dental-charts/${otherChart}/teeth`).set(bearer(ctx.ownerToken))).body.data;
      expect(teeth.find((t) => t.tooth_number === 20)!.mobility_latest).toMatchObject({ value: 1, source: 'chart' });
      expect(teeth.find((t) => t.tooth_number === 21)!.mobility_latest).toMatchObject({ value: 2, source: 'perio', exam_id: old, exam_date: isoDay(daysAgo(60)) });
    });

    it('shows nothing on a missing tooth, and no exam value to a user who may not read perio charts', async () => {
      await prisma.rolePermission.deleteMany({ where: { role_id: ctx.roles.assistant, permission: { resource: 'perio_chart', action: 'read' } } });
      expect((await toothOf(14, ctx.assistantToken)).mobility_latest).toBeNull();
      expect((await toothOf(3, ctx.assistantToken)).mobility_latest).toMatchObject({ value: 2, source: 'chart' });

      await putTooth(14, { status: 'missing' });
      expect((await toothOf(14)).mobility_latest).toBeNull();
    });
  });

  describe('orthodontic markers (rule 18, FR-047)', () => {
    it('sets and clears each marker, returned by the teeth list', async () => {
      const set = await putTooth(8, { ortho_appliance: 'bracket', ortho_drift: 'mesial', ortho_vertical: 'extrusion', ortho_rotated: true });
      expect(set.status).toBe(200);
      expect(set.body.data).toMatchObject({ ortho_appliance: 'bracket', ortho_drift: 'mesial', ortho_vertical: 'extrusion', ortho_rotated: true, warnings: [] });
      expect(await toothOf(8)).toMatchObject({ ortho_appliance: 'bracket', ortho_drift: 'mesial', ortho_vertical: 'extrusion', ortho_rotated: true });

      const cleared = await putTooth(8, { ortho_appliance: 'band', ortho_drift: null, ortho_vertical: 'intrusion', ortho_rotated: false });
      expect(cleared.body.data).toMatchObject({ ortho_appliance: 'band', ortho_drift: null, ortho_vertical: 'intrusion', ortho_rotated: false });
      expect((await toothOf(9)).ortho_rotated).toBe(false);
    });

    it('refuses unknown markers as malformed', async () => {
      expect((await putTooth(8, { ortho_appliance: 'wire' })).status).toBe(400);
      expect((await putTooth(8, { ortho_drift: 'buccal' })).status).toBe(400);
      expect((await putTooth(8, { ortho_vertical: 'up' })).status).toBe(400);
      expect((await putTooth(8, { ortho_rotated: 'yes' })).status).toBe(400);
      expect((await putTooth(8, {})).status).toBe(400);
    });

    it('audits them like the status and lists them in the tooth history', async () => {
      const tooth = await record(9);
      expect((await putTooth(9, { ortho_appliance: 'band', ortho_rotated: true })).status).toBe(200);
      const entry = await waitForAudit({ entity_type: 'tooth_record', entity_id: tooth.id, action: 'update' });
      expect(entry.changes).toMatchObject({ ortho_appliance: { before: null, after: 'band' }, ortho_rotated: { before: false, after: true } });

      const history = await request(app).get(`/api/v1/patients/${ctx.patientId}/teeth/9/history?kinds=status`).set(bearer(ctx.ownerToken));
      const changes = history.body.data.entries.map((e: { data: { changes: Record<string, Change> } }) => e.data.changes);
      expect(changes).toContainEqual({ ortho_appliance: { before: null, after: 'band' }, ortho_rotated: { before: false, after: true } });
    });
  });
});
