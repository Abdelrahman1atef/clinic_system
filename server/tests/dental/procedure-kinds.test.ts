import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider } from '../setup/scheduling';

type ToothRow = { id: string; tooth_number: number; procedure_count: number; procedures: { id: string; kind: string; surfaces: string[] }[] };

/** Spec 010 amendment B — FR-032–FR-036 (MVP spec v1.2 §10 procedure kinds, §12 Service.dental_kind). */
describe('dental: procedure kinds', () => {
  let ctx: SeededContext;
  let token: string;
  let provider: { id: string; token: string };
  let patientId: string;
  let encounterId: string;
  let chartId: string;
  let fillingServiceId: string;
  let plainServiceId: string;

  const addProcedure = (body: Record<string, unknown>) =>
    request(app).post(`/api/v1/encounters/${encounterId}/procedures`).set(bearer(provider.token)).send({ name: 'Work', unit_price: '100', ...body });
  const updateProcedure = (id: string, body: Record<string, unknown>) => request(app).put(`/api/v1/procedures/${id}`).set(bearer(provider.token)).send(body);
  const rowOf = (procedureId: string) => prisma.toothProcedure.findUniqueOrThrow({ where: { procedure_id: procedureId } });
  const teeth = async (): Promise<ToothRow[]> => (await request(app).get(`/api/v1/dental-charts/${chartId}/teeth`).set(bearer(token))).body.data;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    const seeded = await seedBranchCalendar(ctx);
    patientId = seeded.patient.id;
    provider = await seedProvider(app, ctx, { schedule: false });
    fillingServiceId = (await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Composite filling', duration: 45, default_price: 350, dental_kind: 'filling' } })).id;
    plainServiceId = (await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Consultation', duration: 20, default_price: 100 } })).id;
    encounterId = (await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: patientId })).body.data.id;
    chartId = (await request(app).get(`/api/v1/patients/${patientId}/dental-chart`).set(bearer(token))).body.data.id;
  });
  afterAll(disconnectDb);

  it('stores dental.kind on the tooth entry and echoes it in the procedure response', async () => {
    const res = await addProcedure({ tooth_number: 3, dental: { kind: 'crown' } });
    expect(res.status).toBe(201);
    expect(res.body.data.dental).toMatchObject({ kind: 'crown' });
    expect((await rowOf(res.body.data.id)).kind).toBe('crown');
  });

  it("takes the service's dental kind when none is sent, else other", async () => {
    const fromService = await addProcedure({ service_id: fillingServiceId, tooth_number: 14, tooth_surface: ['M', 'O'] });
    expect(fromService.status).toBe(201);
    expect((await rowOf(fromService.body.data.id)).kind).toBe('filling');

    const plainService = await addProcedure({ service_id: plainServiceId, tooth_number: 12 });
    expect((await rowOf(plainService.body.data.id)).kind).toBe('other');

    const custom = await addProcedure({ tooth_number: 13 });
    expect((await rowOf(custom.body.data.id)).kind).toBe('other');
  });

  it('an explicit kind wins over the service kind', async () => {
    const res = await addProcedure({ service_id: fillingServiceId, tooth_number: 15, dental: { kind: 'inlay_onlay' } });
    expect((await rowOf(res.body.data.id)).kind).toBe('inlay_onlay');
  });

  it('keeps the kind on an edit without one and replaces it on an edit with one', async () => {
    const created = await addProcedure({ tooth_number: 8, dental: { kind: 'crown', material: 'zirconia' } });
    const notesOnly = await updateProcedure(created.body.data.id, { notes: 'adjusted' });
    expect(notesOnly.status).toBe(200);
    expect((await rowOf(created.body.data.id)).kind).toBe('crown');

    const rekinded = await updateProcedure(created.body.data.id, { dental: { kind: 'veneer', material: 'porcelain' } });
    expect(rekinded.status).toBe(200);
    expect(rekinded.body.data.dental).toMatchObject({ kind: 'veneer', material: 'porcelain' });
  });

  it('a status-only cancel keeps kind, material, shade and notes', async () => {
    const created = await addProcedure({ tooth_number: 9, dental: { kind: 'filling', material: 'composite', shade: 'A2', notes: 'deep' } });
    const cancelled = await updateProcedure(created.body.data.id, { status: 'cancelled' });
    expect(cancelled.status).toBe(200);
    const row = await rowOf(created.body.data.id);
    expect(row).toMatchObject({ kind: 'filling', material: 'composite', shade: 'A2', notes: 'deep' });
  });

  it('an entry created by adding a tooth number on edit follows the recording rule', async () => {
    const created = await addProcedure({ service_id: fillingServiceId });
    expect(await prisma.toothProcedure.findUnique({ where: { procedure_id: created.body.data.id } })).toBeNull();
    await updateProcedure(created.body.data.id, { tooth_number: 19, tooth_surface: ['O'] });
    expect((await rowOf(created.body.data.id)).kind).toBe('filling');
  });

  it('refuses an unknown kind with a field error and writes nothing', async () => {
    const before = await prisma.procedure.count();
    const res = await addProcedure({ tooth_number: 4, dental: { kind: 'bogus' } });
    expect(res.status).toBe(400);
    expect(res.body.error.map((e: { field: string }) => e.field)).toContain('dental.kind');
    expect(await prisma.procedure.count()).toBe(before);
  });

  it('lists each tooth\'s existing work — cancelled and cleared entries excluded', async () => {
    const kept = await addProcedure({ tooth_number: 30, tooth_surface: ['O'], dental: { kind: 'filling' } });
    const cancelled = await addProcedure({ tooth_number: 30, dental: { kind: 'crown' } });
    await updateProcedure(cancelled.body.data.id, { status: 'cancelled' });
    const cleared = await addProcedure({ tooth_number: 30, dental: { kind: 'root_canal' } });
    await updateProcedure(cleared.body.data.id, { tooth_number: null });

    const tooth30 = (await teeth()).find((t) => t.tooth_number === 30)!;
    // 021 US6: each entry also carries its material (free text and code), the pin and the teeth spanning work covers.
    expect(tooth30.procedures).toEqual([
      { id: (await rowOf(kept.body.data.id)).id, kind: 'filling', surfaces: ['O'], material: null, material_code: null, parapulpal_pin: false, covered_teeth: [] },
    ]);
    expect(tooth30.procedure_count).toBe(tooth30.procedures.length);
    for (const tooth of await teeth()) expect(tooth.procedure_count).toBe(tooth.procedures.length);
  });

  it('the tooth procedure history carries the kind', async () => {
    const created = await addProcedure({ tooth_number: 20, dental: { kind: 'sealant' } });
    const toothId = (await rowOf(created.body.data.id)).tooth_record_id;
    const res = await request(app).get(`/api/v1/teeth/${toothId}/procedures`).set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.data[0]).toMatchObject({ kind: 'sealant', procedure: { id: created.body.data.id } });
  });

  it('GET /services returns dental_kind (null when unset)', async () => {
    const res = await request(app).get('/api/v1/services').set(bearer(token));
    expect(res.status).toBe(200);
    const byName = Object.fromEntries(res.body.data.items.map((s: { name: string; dental_kind: string | null }) => [s.name, s.dental_kind]));
    expect(byName['Composite filling']).toBe('filling');
    expect(byName.Consultation).toBeNull();
  });
});
