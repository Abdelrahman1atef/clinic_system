import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider } from '../setup/scheduling';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg, msgWith } from '../setup/i18n';
import { seedBranchServices, seedBranchServicesReport } from '../../src/modules/service/service.service';

type WorkRow = { id: string; kind: string; surfaces: string[]; material_code: string | null; parapulpal_pin: boolean; covered_teeth: number[]; material: string | null };
type ToothRow = { id: string; tooth_number: number; status: string; missing_detail: string | null; procedures: WorkRow[] };

/**
 * 021 US6 (FR-038–FR-044, MVP v1.16 §10 rules 15 and 19, *Dental Materials*, data-model A.2/A.3, §21 chart depth edge
 * cases 2, 3 and 9): procedures record a material allowed for their kind, a parapulpal pin on fillings, the teeth a
 * denture or bar covers (the row sits on the lowest), and the new kinds; only the combinations of table A.3 are refused,
 * contradictions save with warnings. A missing tooth can carry a socket or a closed gap until its status changes.
 */
describe('dental depth: restorations, prosthetics and endodontics', () => {
  let ctx: SeededContext;
  let token: string;
  let provider: { id: string; token: string };
  let patientId: string;
  let encounterId: string;
  let chartId: string;

  const addProcedure = (body: Record<string, unknown>) =>
    request(app).post(`/api/v1/encounters/${encounterId}/procedures`).set(bearer(provider.token)).send({ name: 'Work', unit_price: '100', ...body });
  const updateProcedure = (id: string, body: Record<string, unknown>) => request(app).put(`/api/v1/procedures/${id}`).set(bearer(provider.token)).send(body);
  const rowOf = (procedureId: string) => prisma.toothProcedure.findUniqueOrThrow({ where: { procedure_id: procedureId }, include: { tooth_record: true } });
  const listTeeth = async (): Promise<ToothRow[]> => (await request(app).get(`/api/v1/dental-charts/${chartId}/teeth`).set(bearer(token))).body.data;
  const toothOf = async (n: number) => (await listTeeth()).find((t) => t.tooth_number === n)!;
  const record = (n: number) => prisma.toothRecord.findUniqueOrThrow({ where: { dental_chart_id_tooth_number: { dental_chart_id: chartId, tooth_number: n } } });
  const setStatus = async (numbers: number[], status: 'present' | 'missing' | 'implant') =>
    prisma.toothRecord.updateMany({ where: { dental_chart_id: chartId, tooth_number: { in: numbers } }, data: { status } });
  const putTooth = async (n: number, body: Record<string, unknown>) => request(app).put(`/api/v1/teeth/${(await record(n)).id}`).set(bearer(token)).send(body);
  const procedureCount = () => prisma.procedure.count({ where: { encounter_id: encounterId } });
  // A rule refusal from a procedure write names the tooth it is about - the tooth the work sits on, or for a span the covered
  // tooth that refuses it. The two refusals about the covered set itself name none: no one tooth is at fault.
  const refusal = (key: string, field: string, tooth?: number) => ({ field, message: msg(key), ...(tooth === undefined ? {} : { tooth_number: tooth }) });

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

  it('stores the material a kind allows and returns it with the procedure and in the teeth list (A.2, scenario 1)', async () => {
    const res = await addProcedure({ tooth_number: 3, dental: { kind: 'crown', material_code: 'zirconia', shade: 'A2' } });
    expect(res.status).toBe(201);
    expect(res.body.data.dental).toMatchObject({ kind: 'crown', material_code: 'zirconia', parapulpal_pin: false, covered_teeth: [] });
    expect(res.body.data).not.toHaveProperty('warnings');
    expect(await rowOf(res.body.data.id)).toMatchObject({ material_code: 'zirconia', material: null });

    const work = (await toothOf(3)).procedures.find((p) => p.kind === 'crown')!;
    expect(work).toMatchObject({ material_code: 'zirconia', parapulpal_pin: false, covered_teeth: [], material: null });
  });

  it('refuses a material the kind does not take, naming the allowed ones, and stores nothing (edge case 2)', async () => {
    const before = await procedureCount();
    const res = await addProcedure({ tooth_number: 14, tooth_surface: ['O'], dental: { kind: 'filling', material_code: 'zirconia' } });
    expect(res.status).toBe(422);
    const allowed = { allowed: 'amalgam, composite, glass_ionomer, temporary' };
    expect(res.body.message).toBe(msgWith('dental.material_not_allowed', allowed));
    expect(res.body.error).toEqual([{ field: 'dental.material_code', message: msgWith('dental.material_not_allowed', allowed), tooth_number: 14 }]);

    expect((await addProcedure({ tooth_number: 14, dental: { kind: 'root_canal', material_code: 'composite' } })).status).toBe(422);
    expect((await addProcedure({ tooth_number: 14, dental: { kind: 'veneer', material_code: 'metal_ceramic' } })).status).toBe(422);
    expect(await procedureCount()).toBe(before);

    // An unknown code is a malformed request.
    expect((await addProcedure({ tooth_number: 14, dental: { kind: 'filling', material_code: 'porcelain' } })).status).toBe(400);
  });

  it('keeps free-text material: rows recorded before 021 and kind other (FR-038, scenario 5)', async () => {
    const legacy = await addProcedure({ tooth_number: 13, dental: { kind: 'crown', material: 'Porcelain fused to metal' } });
    expect(legacy.status).toBe(201);
    expect(await rowOf(legacy.body.data.id)).toMatchObject({ material: 'Porcelain fused to metal', material_code: null });

    const notes = await updateProcedure(legacy.body.data.id, { notes: 'cemented' });
    expect(notes.status).toBe(200);
    expect(notes.body.data.dental).toMatchObject({ material: 'Porcelain fused to metal', material_code: null });

    const other = await addProcedure({ tooth_number: 13, dental: { kind: 'other', material: 'Splint wire' } });
    expect((await rowOf(other.body.data.id)).material).toBe('Splint wire');
  });

  it('takes a parapulpal pin on a filling only (FR-041)', async () => {
    const pinned = await addProcedure({ tooth_number: 19, tooth_surface: ['M', 'O'], dental: { kind: 'filling', material_code: 'amalgam', parapulpal_pin: true } });
    expect(pinned.status).toBe(201);
    expect(await rowOf(pinned.body.data.id)).toMatchObject({ parapulpal_pin: true, material_code: 'amalgam' });

    const crown = await addProcedure({ tooth_number: 19, dental: { kind: 'crown', parapulpal_pin: true } });
    expect(crown.status).toBe(422);
    expect(crown.body.error).toEqual([refusal('dental.parapulpal_pin_not_allowed', 'dental.parapulpal_pin', 19)]);
    expect((await addProcedure({ tooth_number: 19, dental: { kind: 'filling', parapulpal_pin: 'yes' } })).status).toBe(400);
  });

  it('records a partial denture once, on the lowest covered tooth, with the covered teeth (FR-040, scenario 2)', async () => {
    await setStatus([4, 5, 12], 'missing');
    const res = await addProcedure({ tooth_number: 5, dental: { kind: 'removable_partial_denture', material_code: 'acrylic', covered_teeth: [12, 5, 4, 12] } });
    expect(res.status).toBe(201);
    expect(res.body.data).not.toHaveProperty('warnings');
    const row = await rowOf(res.body.data.id);
    expect(row.tooth_record.tooth_number).toBe(4);
    expect(row.covered_teeth).toEqual([4, 5, 12]);
    expect(res.body.data.dental.covered_teeth).toEqual([4, 5, 12]);

    const teeth = await listTeeth();
    expect(teeth.find((t) => t.tooth_number === 4)!.procedures.filter((p) => p.kind === 'removable_partial_denture')).toHaveLength(1);
    expect(teeth.find((t) => t.tooth_number === 5)!.procedures).toEqual([]);
  });

  it('warns when a denture covers teeth recorded as present (rule 19)', async () => {
    const res = await addProcedure({ tooth_number: 20, dental: { kind: 'removable_partial_denture', covered_teeth: [20, 21] } });
    expect(res.status).toBe(201);
    expect(res.body.data.warnings).toEqual(['dental.warn_denture_over_present']);
  });

  it('refuses covered teeth that are absent, span both arches, leave out the procedure tooth or belong to another kind (edge case 3)', async () => {
    const before = await procedureCount();
    const invalid = refusal('dental.covered_teeth_invalid', 'dental.covered_teeth');
    expect((await addProcedure({ tooth_number: 4, dental: { kind: 'removable_partial_denture' } })).body.error).toEqual([invalid]);
    expect((await addProcedure({ tooth_number: 4, dental: { kind: 'removable_full_denture', covered_teeth: [4, 20] } })).body.error).toEqual([invalid]);
    expect((await addProcedure({ tooth_number: 4, dental: { kind: 'removable_partial_denture', covered_teeth: [5, 12] } })).body.error).toEqual([invalid]);
    const crown = await addProcedure({ tooth_number: 3, dental: { kind: 'crown', covered_teeth: [3, 4] } });
    expect(crown.status).toBe(422);
    expect(crown.body.error).toEqual([invalid]);
    expect(await procedureCount()).toBe(before);
    expect((await addProcedure({ tooth_number: 4, dental: { kind: 'removable_partial_denture', covered_teeth: ['four'] } })).status).toBe(400);
  });

  it('applies table A.3: implants, missing teeth and retained roots take only their kinds (FR-039)', async () => {
    await setStatus([30], 'implant');
    const kindRefusal = (tooth: number) => refusal('dental.kind_not_allowed_on_state', 'dental.kind', tooth);
    expect((await addProcedure({ tooth_number: 30, dental: { kind: 'veneer' } })).body.error).toEqual([kindRefusal(30)]);
    expect((await addProcedure({ tooth_number: 30, dental: { kind: 'healing_abutment' } })).status).toBe(201);
    expect((await addProcedure({ tooth_number: 30, dental: { kind: 'crown', material_code: 'metal_ceramic' } })).status).toBe(201);

    // Implant-only kinds are refused on a natural tooth; a crown is refused on a gap, a pontic accepted.
    expect((await addProcedure({ tooth_number: 29, dental: { kind: 'locator_attachment' } })).body.error).toEqual([kindRefusal(29)]);
    await setStatus([31], 'missing');
    expect((await addProcedure({ tooth_number: 31, dental: { kind: 'crown' } })).body.error).toEqual([kindRefusal(31)]);
    expect((await addProcedure({ tooth_number: 31, dental: { kind: 'bridge_pontic', material_code: 'zirconia' } })).status).toBe(201);

    // A retained root: extraction or post and core only.
    await request(app).post(`/api/v1/teeth/${(await record(28)).id}/conditions`).set(bearer(token)).send({ condition: 'retained_root', severity: 'moderate' });
    expect((await addProcedure({ tooth_number: 28, tooth_surface: ['O'], dental: { kind: 'filling' } })).body.error).toEqual([kindRefusal(28)]);
    expect((await addProcedure({ tooth_number: 28, dental: { kind: 'post_core', material_code: 'fibre' } })).status).toBe(201);
  });

  it('checks spanning work over its covered teeth: an overdenture on a gap and implants, never a bar on a natural tooth', async () => {
    await setStatus([17], 'missing');
    await setStatus([18, 24], 'implant');
    // The lowest covered tooth (the row) is missing: the span is held by the implants (US5 open issue).
    const overdenture = await addProcedure({ tooth_number: 18, dental: { kind: 'locator_overdenture', material_code: 'acrylic', covered_teeth: [17, 18, 24] } });
    expect(overdenture.status).toBe(201);
    expect((await rowOf(overdenture.body.data.id)).tooth_record.tooth_number).toBe(17);

    const noImplant = await addProcedure({ tooth_number: 17, dental: { kind: 'bar_overdenture', covered_teeth: [17] } });
    expect(noImplant.status).toBe(422);
    expect(noImplant.body.error).toEqual([refusal('dental.span_needs_implant', 'dental.covered_teeth')]);

    const bar = await addProcedure({ tooth_number: 18, dental: { kind: 'bar_attachment', covered_teeth: [18, 23, 24] } });
    expect(bar.status).toBe(422);
    // 23 is the covered tooth that refuses the bar (18 and 24 are the implants).
    expect(bar.body.error).toEqual([refusal('dental.kind_not_allowed_on_state', 'dental.covered_teeth', 23)]);
    expect((await addProcedure({ tooth_number: 24, dental: { kind: 'bar_attachment', covered_teeth: [17, 18, 24] } })).status).toBe(201);
  });

  it('saves a root canal on a missing tooth with a warning (rule 19, scenario 6)', async () => {
    await setStatus([2], 'missing');
    const res = await addProcedure({ tooth_number: 2, dental: { kind: 'root_canal' } });
    expect(res.status).toBe(201);
    expect(res.body.data.warnings).toEqual(['dental.warn_work_on_missing']);
  });

  it('checks the tooth state only when the work lands: an extraction re-saved on the tooth it left missing is not refused', async () => {
    const created = await addProcedure({ tooth_number: 15, dental: { kind: 'extraction' } });
    expect(created.status).toBe(201);
    expect((await record(15)).status).toBe('missing');
    const edited = await updateProcedure(created.body.data.id, { notes: 'sutured', dental: { kind: 'extraction' } });
    expect(edited.status).toBe(200);
    // Moving it to a missing tooth lands it again — saved with the warning.
    const moved = await updateProcedure(created.body.data.id, { tooth_number: 2, dental: { kind: 'extraction' } });
    expect(moved.status).toBe(200);
    expect(moved.body.data.warnings).toEqual(['dental.warn_work_on_missing']);
    // A status-only cancel is never refused and keeps the stored fields.
    expect((await updateProcedure(created.body.data.id, { status: 'cancelled' })).status).toBe(200);
  });

  it('records the new kinds; a dressing then a root filling stay on the tooth in order (FR-040, FR-044, scenario 3)', async () => {
    for (const kind of ['crown_preparation', 'apicoectomy']) expect((await addProcedure({ tooth_number: 8, dental: { kind } })).status).toBe(201);
    const dressing = await addProcedure({ tooth_number: 9, dental: { kind: 'endo_dressing' } });
    expect(dressing.status).toBe(201);
    const filled = await addProcedure({ tooth_number: 9, dental: { kind: 'root_filling_incomplete' } });
    expect(filled.status).toBe(201);
    expect((await toothOf(9)).procedures.map((p) => p.kind)).toEqual(['endo_dressing', 'root_filling_incomplete']);
    expect((await toothOf(8)).procedures.map((p) => p.kind)).toEqual(['crown_preparation', 'apicoectomy']);
  });

  it('records crown margin leakage, filling defects per surface and open contacts on M or D (FR-041, scenario 4)', async () => {
    const add = async (n: number, body: Record<string, unknown>) =>
      request(app).post(`/api/v1/teeth/${(await record(n)).id}/conditions`).set(bearer(token)).send({ severity: 'moderate', ...body });
    const leakage = await add(3, { condition: 'crown_margin_leakage' });
    expect(leakage.status).toBe(201);
    expect(leakage.body.data.warnings).toEqual([]);
    expect((await add(19, { condition: 'filling_defect', detail: 'fracture' })).body.error).toEqual([refusal('dental.surfaces_required', 'surfaces')]);
    const defect = await add(19, { condition: 'filling_defect', detail: 'marginal', surfaces: ['M'] });
    expect(defect.status).toBe(201);
    expect(defect.body.data).toMatchObject({ detail: 'marginal', surfaces: ['M'] });
    expect((await add(19, { condition: 'open_contact', surfaces: ['D'] })).status).toBe(201);
    expect((await add(19, { condition: 'open_contact', surfaces: ['B'] })).body.error).toEqual([refusal('dental.open_contact_surfaces', 'surfaces')]);
  });

  it('keeps a socket or closed gap on a missing tooth only and clears it on any status change (edge case 9)', async () => {
    await setStatus([32], 'present');
    const refused = await putTooth(32, { missing_detail: 'fresh_socket' });
    expect(refused.status).toBe(422);
    expect(refused.body.error).toEqual([refusal('dental.missing_detail_requires_missing', 'missing_detail')]);
    expect((await putTooth(32, { missing_detail: 'half_open' })).status).toBe(400);

    const set = await putTooth(32, { status: 'missing', missing_detail: 'closed_gap' });
    expect(set.status).toBe(200);
    expect(set.body.data).toMatchObject({ status: 'missing', missing_detail: 'closed_gap', warnings: [] });
    expect((await toothOf(32)).missing_detail).toBe('closed_gap');
    expect((await putTooth(32, { missing_detail: 'fresh_socket' })).body.data.missing_detail).toBe('fresh_socket');

    // A status change clears it: one tooth, the bulk status and the implant rule (§10 rule 8).
    expect((await putTooth(32, { status: 'present' })).body.data.missing_detail).toBeNull();
    await putTooth(32, { status: 'missing', missing_detail: 'fresh_socket' });
    const bulk = await request(app).post(`/api/v1/dental-charts/${chartId}/teeth/status/bulk`).set(bearer(token)).send({ tooth_ids: [(await record(32)).id], status: 'impacted' });
    expect(bulk.status).toBe(200);
    expect((await record(32)).missing_detail).toBeNull();
    await putTooth(32, { status: 'missing', missing_detail: 'fresh_socket' });
    const implant = await addProcedure({ tooth_number: 32, dental: { kind: 'implant' } });
    expect(implant.status).toBe(201);
    const after = await record(32);
    expect(after).toMatchObject({ status: 'implant', missing_detail: null });
    const entry = await waitForAudit({ entity_type: 'tooth_record', entity_id: after.id, description: `procedure:${implant.body.data.id}` });
    expect(entry.changes).toEqual({ status: { before: 'missing', after: 'implant' }, missing_detail: { before: 'fresh_socket', after: null } });
  });

  it("lists work covering a tooth in that tooth's history (US2)", async () => {
    const res = await request(app).get(`/api/v1/patients/${patientId}/teeth/5/history?kinds=procedures`).set(bearer(token));
    expect(res.status).toBe(200);
    const denture = res.body.data.entries.find((e: { data: { kind: string } }) => e.data.kind === 'removable_partial_denture');
    expect(denture.data).toMatchObject({ tooth_number: 5, covered: true, material_code: 'acrylic', covered_teeth: [4, 5, 12] });
  });

  it('seeds services for the new kinds once, insert-only, and the catalogue returns their kind (T076)', async () => {
    const first = await seedBranchServices(ctx.branchId, ctx.organizationId);
    expect(first).toBeGreaterThan(0);
    const renamed = await prisma.service.findFirstOrThrow({ where: { branch_id: ctx.branchId, dental_kind: 'removable_partial_denture' } });
    await prisma.service.update({ where: { id: renamed.id }, data: { default_price: 999 } });
    expect(await seedBranchServices(ctx.branchId, ctx.organizationId)).toBe(0);
    expect(Number((await prisma.service.findUniqueOrThrow({ where: { id: renamed.id } })).default_price)).toBe(999);

    const res = await request(app).get('/api/v1/services').set(bearer(token));
    const kinds = new Set(res.body.data.items.map((s: { dental_kind: string | null }) => s.dental_kind));
    for (const kind of ['removable_partial_denture', 'removable_full_denture', 'healing_abutment', 'locator_attachment', 'locator_overdenture', 'apicoectomy', 'endo_dressing', 'crown_preparation']) {
      expect(kinds.has(kind)).toBe(true);
    }
  });

  // Owner report 2026-12-23 (#527): a clinic renames a service it sells differently. Matching by English name alone made
  // that row look missing, so a second run of the seeder put the catalogue's name back beside it - two rows for one entry,
  // and two prices a receptionist could pick between. The source code still names the entry under the clinic's own name.
  it('keeps a renamed catalogue entry and reports it, instead of adding it a second time', async () => {
    await seedBranchServices(ctx.branchId, ctx.organizationId);
    const row = await prisma.service.findFirstOrThrow({ where: { branch_id: ctx.branchId, code: 'DENT-37' } });
    // A price the clinic set is part of what must survive, not only the name: the row is recognised by its code now, and the
    // seeder writes only into columns that are still empty.
    await prisma.service.update({ where: { id: row.id }, data: { name: 'Denture, complete (upper)', default_price: 1234 } });

    const summary = await seedBranchServicesReport(ctx.branchId, ctx.organizationId);
    expect(summary.added).toBe(0);
    expect(summary.renamed).toEqual([{ seed: 'Complete Acrylic Denture', kept: 'Denture, complete (upper)', code: 'DENT-37' }]);
    expect(await prisma.service.count({ where: { branch_id: ctx.branchId, code: 'DENT-37' } })).toBe(1);
    const kept = await prisma.service.findFirstOrThrow({ where: { branch_id: ctx.branchId, code: 'DENT-37' } });
    expect(Number(kept.default_price)).toBe(1234);
    expect(kept.name).toBe('Denture, complete (upper)');
  });
});
