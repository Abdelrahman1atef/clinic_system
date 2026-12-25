import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider } from '../setup/scheduling';
import { msg } from '../setup/i18n';

type ToothRow = {
  id: string;
  tooth_number: number;
  conditions: { id: string; condition: string; detail: string | null; lesion_type: string | null; surface_details: unknown; secondary: boolean; under_crown: boolean }[];
};

/**
 * 021 US5 (FR-033–FR-037, MVP v1.16 §10 rule 14 and *Condition Details*, §21 chart depth edge case 1): a condition carries
 * the detail its type allows — pulp and apical state, lesion type, resorption, discoloration and root-caries activity,
 * and for caries per-surface ICDAS / radiographic depth with the secondary and under-crown flags. Anything else is
 * refused field by field (422); conditions recorded before 021 read and edit as before.
 */
describe('dental depth: condition detail', () => {
  let ctx: SeededContext;
  let token: string;
  let patientId: string;
  let chartId: string;
  let teeth: ToothRow[];

  const idOf = (n: number) => teeth.find((t) => t.tooth_number === n)!.id;
  const add = (tooth: number, body: Record<string, unknown>) =>
    request(app).post(`/api/v1/teeth/${idOf(tooth)}/conditions`).set(bearer(token)).send({ severity: 'moderate', ...body });
  const update = (id: string, body: Record<string, unknown>) => request(app).put(`/api/v1/tooth-conditions/${id}`).set(bearer(token)).send(body);
  const bulk = (numbers: number[], body: Record<string, unknown>) =>
    request(app).post(`/api/v1/dental-charts/${chartId}/conditions/bulk`).set(bearer(token)).send({ tooth_ids: numbers.map(idOf), severity: 'mild', ...body });
  const listTeeth = async (): Promise<ToothRow[]> => (await request(app).get(`/api/v1/dental-charts/${chartId}/teeth`).set(bearer(token))).body.data;
  const conditionCount = () => prisma.toothCondition.count({ where: { tooth_record: { dental_chart_id: chartId } } });
  const refusal = (key: string, field: string) => ({ field, message: msg(key) });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    const seeded = await seedBranchCalendar(ctx);
    patientId = seeded.patient.id;
    const provider = await seedProvider(app, ctx, { schedule: false });
    await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: patientId });
    chartId = (await request(app).get(`/api/v1/patients/${patientId}/dental-chart`).set(bearer(token))).body.data.id;
    teeth = await listTeeth();
  });
  afterAll(disconnectDb);

  it('keeps each surface\'s ICDAS and depth on a caries (scenario 1) and returns them in the teeth list (T070)', async () => {
    const res = await add(3, { condition: 'caries', surfaces: ['M', 'O'], surface_details: { O: { icdas: 5, radiographic_depth: 'D2' }, M: { icdas: 2 } } });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      condition: 'caries', detail: null, lesion_type: null, secondary: false, under_crown: false,
      surface_details: { M: { icdas: 2 }, O: { icdas: 5, radiographic_depth: 'D2' } },
    });
    expect(res.body.data.warnings).toEqual([]);

    const row = (await listTeeth()).find((t) => t.tooth_number === 3)!.conditions.find((c) => c.id === res.body.data.id)!;
    expect(row).toMatchObject({ detail: null, lesion_type: null, secondary: false, under_crown: false, surface_details: { M: { icdas: 2 }, O: { icdas: 5, radiographic_depth: 'D2' } } });
  });

  it('records secondary caries and caries under a crown (scenario 2)', async () => {
    const res = await add(14, { condition: 'caries', surfaces: ['O'], secondary: true, under_crown: true });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ secondary: true, under_crown: true });
  });

  it('accepts the detail each type allows — pulp, apical, abscess, resorption, discoloration, root caries (FR-033, scenario 3)', async () => {
    for (const [condition, detail] of [
      ['pulpitis', 'irreversible'], ['periapical_lesion', 'asymptomatic_apical_periodontitis'], ['abscess', 'acute_apical'],
      ['resorption', 'internal'], ['discoloration', 'non_vital'], ['root_caries', 'arrested'],
    ]) {
      const res = await add(19, { condition, detail });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ condition, detail });
    }
    const lesion = await add(19, { condition: 'periapical_lesion', detail: 'condensing_osteitis', lesion_type: 'granuloma' });
    expect(lesion.status).toBe(201);
    expect(lesion.body.data.lesion_type).toBe('granuloma');
  });

  it('refuses a detail of another type with a field message, and stores nothing (FR-037)', async () => {
    const count = await conditionCount();
    const res = await add(19, { condition: 'pulpitis', detail: 'acute_apical' });
    expect(res.status).toBe(422);
    expect(res.body.message).toBe(msg('dental.detail_not_allowed'));
    expect(res.body.error).toEqual([refusal('dental.detail_not_allowed', 'detail')]);

    expect((await add(19, { condition: 'caries', detail: 'reversible' })).body.error).toEqual([refusal('dental.detail_not_allowed', 'detail')]);
    expect(await conditionCount()).toBe(count);
  });

  it('takes a lesion type on a periapical lesion only', async () => {
    const res = await add(19, { condition: 'abscess', detail: 'chronic_apical', lesion_type: 'abscess' });
    expect(res.status).toBe(422);
    expect(res.body.error).toEqual([refusal('dental.lesion_type_not_allowed', 'lesion_type')]);
  });

  it('refuses an ICDAS code on an abscess (scenario 5) and the caries flags on other types', async () => {
    const icdas = await add(19, { condition: 'abscess', surface_details: { O: { icdas: 3 } } });
    expect(icdas.status).toBe(422);
    expect(icdas.body.error).toEqual([refusal('dental.caries_detail_only', 'surface_details')]);

    const flags = await add(19, { condition: 'fracture', secondary: true, under_crown: true });
    expect(flags.status).toBe(422);
    // The envelope names the first reason; both travel in `error` (the generic key told a reader nothing).
    expect(flags.body.message).toBe(msg('dental.caries_detail_only'));
    expect(flags.body.error).toEqual([refusal('dental.caries_detail_only', 'secondary'), refusal('dental.caries_detail_only', 'under_crown')]);

    // The false defaults are no detail at all.
    expect((await add(19, { condition: 'fracture', secondary: false, under_crown: false })).status).toBe(201);
  });

  it('keeps per-surface values within the condition\'s surfaces and the tooth\'s anatomy (FR-034, edge case 1)', async () => {
    const outside = await add(3, { condition: 'caries', surfaces: ['M'], surface_details: { O: { icdas: 2 } } });
    expect(outside.status).toBe(422);
    expect(outside.body.error).toEqual([refusal('dental.surface_detail_outside_surfaces', 'surface_details.O')]);

    const notOnTooth = await add(3, { condition: 'caries', surface_details: { I: { icdas: 1 } } });
    expect(notOnTooth.status).toBe(422);
    expect(notOnTooth.body.error).toEqual([refusal('dental.surface_detail_not_on_tooth', 'surface_details.I')]);

    // A whole-tooth caries covers every surface of the tooth.
    const whole = await add(3, { condition: 'caries', surface_details: { O: { icdas: 4 }, B: { radiographic_depth: 'E2' } } });
    expect(whole.status).toBe(201);
    expect(whole.body.data.surface_details).toEqual({ O: { icdas: 4 }, B: { radiographic_depth: 'E2' } });
  });

  it('accepts ICDAS 0–6 and depths E1/E2/D1/D2/D3 only', async () => {
    const tooHigh = await add(3, { condition: 'caries', surfaces: ['O'], surface_details: { O: { icdas: 7 } } });
    expect(tooHigh.status).toBe(422);
    expect(tooHigh.body.error).toEqual([refusal('dental.icdas_invalid', 'surface_details.O.icdas')]);

    const depth = await add(3, { condition: 'caries', surfaces: ['O'], surface_details: { O: { icdas: 3, radiographic_depth: 'D4' } } });
    expect(depth.status).toBe(422);
    expect(depth.body.error).toEqual([refusal('dental.depth_invalid', 'surface_details.O.radiographic_depth')]);

    const extra = await add(3, { condition: 'caries', surfaces: ['O'], surface_details: { O: { icdas: 2, colour: 'brown' } } });
    expect(extra.body.error).toEqual([refusal('dental.surface_detail_invalid', 'surface_details.O')]);

    for (const icdas of [0, 6]) expect((await add(3, { condition: 'caries', surfaces: ['O'], surface_details: { O: { icdas } } })).status).toBe(201);
    for (const radiographic_depth of ['E1', 'E2', 'D1', 'D2', 'D3']) {
      expect((await add(3, { condition: 'caries', surfaces: ['D'], surface_details: { D: { radiographic_depth } } })).status).toBe(201);
    }
  });

  it('refuses malformed detail values with the usual 400 envelope', async () => {
    for (const body of [
      { condition: 'pulpitis', detail: 'chronic' },
      { condition: 'periapical_lesion', lesion_type: 'tumour' },
      { condition: 'caries', surface_details: 'O:5' },
      { condition: 'caries', secondary: 'yes' },
    ]) {
      expect((await add(3, body)).status).toBe(400);
    }
  });

  it('applies the v1.16 type rules: filling-defect surfaces, open-contact sides, peri-implant on implants', async () => {
    expect((await add(3, { condition: 'filling_defect', detail: 'marginal' })).body.error).toEqual([refusal('dental.surfaces_required', 'surfaces')]);
    expect((await add(3, { condition: 'filling_defect', detail: 'wear', surfaces: ['O'] })).status).toBe(201);
    expect((await add(3, { condition: 'open_contact', surfaces: ['O'] })).body.error).toEqual([refusal('dental.open_contact_surfaces', 'surfaces')]);
    expect((await add(3, { condition: 'open_contact', surfaces: ['D'] })).status).toBe(201);
    expect((await add(3, { condition: 'peri_implantitis' })).body.error).toEqual([refusal('dental.peri_implant_requires_implant', 'condition')]);
  });

  it('returns rule 19 warnings: caries on a missing tooth, crown-margin leakage with no crown', async () => {
    await prisma.toothRecord.update({ where: { id: idOf(30) }, data: { status: 'missing' } });
    const caries = await add(30, { condition: 'caries' });
    expect(caries.status).toBe(201);
    expect(caries.body.data.warnings).toEqual(['dental.warn_work_on_missing']);

    const leakage = await add(31, { condition: 'crown_margin_leakage' });
    expect(leakage.status).toBe(201);
    expect(leakage.body.data.warnings).toEqual(['dental.warn_leakage_without_crown']);
  });

  it('keeps a condition recorded without detail unchanged, and lets it gain detail later (FR-036, scenario 4)', async () => {
    const legacy = await add(4, { condition: 'caries', surfaces: ['M', 'O'] });
    expect(legacy.body.data).toMatchObject({ detail: null, lesion_type: null, surface_details: null, secondary: false, under_crown: false });

    const status = await update(legacy.body.data.id, { status: 'monitoring' });
    expect(status.status).toBe(200);
    expect(status.body.data).toMatchObject({ status: 'monitoring', surface_details: null, secondary: false });

    const detailed = await update(legacy.body.data.id, { surface_details: { M: { icdas: 3 } }, secondary: true });
    expect(detailed.status).toBe(200);
    expect(detailed.body.data).toMatchObject({ surface_details: { M: { icdas: 3 } }, secondary: true });
    expect(detailed.body.data.warnings).toEqual([]);

    // Dropping a surface drops its values; values outside the new surfaces are refused.
    const narrowed = await update(legacy.body.data.id, { surfaces: ['O'] });
    expect(narrowed.status).toBe(200);
    expect(narrowed.body.data.surface_details).toBeNull();
    const outside = await update(legacy.body.data.id, { surfaces: ['O'], surface_details: { M: { icdas: 2 } } });
    expect(outside.status).toBe(422);
    expect(outside.body.error).toEqual([refusal('dental.surface_detail_outside_surfaces', 'surface_details.M')]);
  });

  it('edits the detail of a pulpitis and refuses one of another type', async () => {
    const created = await add(20, { condition: 'pulpitis', detail: 'reversible' });
    const changed = await update(created.body.data.id, { detail: 'irreversible' });
    expect(changed.status).toBe(200);
    expect(changed.body.data.detail).toBe('irreversible');
    const wrong = await update(created.body.data.id, { lesion_type: 'cyst' });
    expect(wrong.status).toBe(422);
    expect(wrong.body.error).toEqual([refusal('dental.lesion_type_not_allowed', 'lesion_type')]);
    const cleared = await update(created.body.data.id, { detail: null });
    expect(cleared.body.data.detail).toBeNull();
  });

  it('bulk accepts a detail only (whole tooth)', async () => {
    const ok = await bulk([5, 6], { condition: 'pulpitis', detail: 'irreversible' });
    expect(ok.status).toBe(201);
    expect(ok.body.data.items.map((c: { detail: string }) => c.detail)).toEqual(['irreversible', 'irreversible']);
    expect(ok.body.data.warnings).toEqual([]);

    const count = await conditionCount();
    const wrongDetail = await bulk([5, 6], { condition: 'pulpitis', detail: 'internal' });
    expect(wrongDetail.status).toBe(422);
    expect(wrongDetail.body.error).toEqual([refusal('dental.detail_not_allowed', 'detail')]);

    const surfaceDetail = await bulk([5, 6], { condition: 'caries', surface_details: { O: { icdas: 2 } }, secondary: true });
    expect(surfaceDetail.status).toBe(422);
    expect(surfaceDetail.body.error).toEqual([refusal('dental.bulk_detail_only', 'surface_details'), refusal('dental.bulk_detail_only', 'secondary')]);

    const lesion = await bulk([5], { condition: 'periapical_lesion', lesion_type: 'cyst' });
    expect(lesion.body.error).toEqual([refusal('dental.bulk_detail_only', 'lesion_type')]);
    expect(await conditionCount()).toBe(count);
  });

  it('names the detail in the tooth history (FR-035)', async () => {
    const res = await request(app).get(`/api/v1/patients/${patientId}/teeth/19/history?kinds=conditions`).set(bearer(token));
    expect(res.status).toBe(200);
    const recorded = (condition: string) =>
      res.body.data.entries.find((e: { data: { event: string; condition: string } }) => e.data.event === 'recorded' && e.data.condition === condition).data;
    expect(recorded('pulpitis')).toMatchObject({ detail: 'irreversible', lesion_type: null, surface_details: null, secondary: false, under_crown: false });
    expect(res.body.data.entries.some((e: { data: { lesion_type: string | null } }) => e.data.lesion_type === 'granuloma')).toBe(true);
    const caries = await request(app).get(`/api/v1/patients/${patientId}/teeth/3/history?kinds=conditions`).set(bearer(token));
    expect(caries.body.data.entries.some((e: { data: { surface_details: unknown } }) => JSON.stringify(e.data.surface_details) === JSON.stringify({ M: { icdas: 2 }, O: { icdas: 5, radiographic_depth: 'D2' } }))).toBe(true);
  });

  it('is guarded by the database too (hand-written CHECKs)', async () => {
    const tooth_record_id = idOf(8);
    await expect(prisma.toothCondition.create({ data: { tooth_record_id, condition: 'fracture', severity: 'mild', lesion_type: 'cyst' } })).rejects.toThrow();
    await expect(prisma.toothCondition.create({ data: { tooth_record_id, condition: 'abscess', severity: 'mild', detail: 'irreversible' } })).rejects.toThrow();
    await expect(prisma.toothCondition.create({ data: { tooth_record_id, condition: 'fracture', severity: 'mild', secondary: true } })).rejects.toThrow();
    await expect(prisma.toothRecord.update({ where: { id: tooth_record_id }, data: { mobility: 4 } })).rejects.toThrow();
  });
});
