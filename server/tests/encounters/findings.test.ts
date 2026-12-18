import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider } from '../setup/scheduling';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { buildSearchText } from '../../src/modules/clinical-catalog/clinical-catalog.service';
import type { ClinicalFindingKind } from '@prisma/client';

/** Spec §9 v1.10 rules 11–12 + §21 Clinical Findings (US1, FR-007–FR-010, SC-006). */
describe('encounters: findings (kinds, catalogue snapshot, rules)', () => {
  let ctx: SeededContext;
  let provider: { id: string; token: string };
  let patientId: string;
  let encounterId: string;

  const item = (over: { kind?: ClinicalFindingKind; code?: string | null; name: string; name_ar: string; is_active?: boolean; organization_id?: string }) =>
    prisma.clinicalCatalogItem.create({
      data: {
        organization_id: over.organization_id ?? ctx.organizationId, kind: over.kind ?? 'diagnosis', code_system: over.code ? 'icd10_cm' : 'local',
        code: over.code ?? null, name: over.name, name_ar: over.name_ar, is_active: over.is_active ?? true,
        search_text: buildSearchText({ code: over.code, name: over.name, name_ar: over.name_ar }),
      },
    });

  const add = (body: Record<string, unknown>, id = encounterId) =>
    request(app).post(`/api/v1/encounters/${id}/diagnoses`).set(bearer(provider.token)).send(body);
  const put = (id: string, body: Record<string, unknown>) => request(app).put(`/api/v1/diagnoses/${id}`).set(bearer(provider.token)).send(body);

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    await loginAs(app);
    const seeded = await seedBranchCalendar(ctx);
    patientId = seeded.patient.id;
    provider = await seedProvider(app, ctx, { schedule: false });
    const created = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: patientId, chief_complaint: 'Findings visit' });
    encounterId = created.body.data.id;
  });
  afterAll(disconnectDb);

  describe('defaults and kind-only fields', () => {
    it('defaults to a confirmed secondary diagnosis with no teeth', async () => {
      const res = await add({ name: 'Pulpitis' });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ kind: 'diagnosis', type: 'secondary', certainty: 'confirmed', catalog_item_id: null, tooth_numbers: [] });
    });

    it('keeps the role and certainty a diagnosis is given', async () => {
      const res = await add({ name: 'Caries', type: 'primary', certainty: 'suspected' });
      expect(res.body.data).toMatchObject({ type: 'primary', certainty: 'suspected' });
    });

    it('records a symptom and a sign without a role or certainty', async () => {
      const symptom = await add({ kind: 'symptom', name: 'Toothache' });
      expect(symptom.status).toBe(201);
      expect(symptom.body.data).toMatchObject({ kind: 'symptom', type: null, certainty: null });
      const sign = await add({ kind: 'sign', name: 'Swelling' });
      expect(sign.body.data).toMatchObject({ kind: 'sign', type: null, certainty: null });
    });

    it('refuses certainty on a symptom and a type on a sign (400)', async () => {
      const certainty = await add({ kind: 'symptom', name: 'Pain', certainty: 'confirmed' });
      expect(certainty.status).toBe(400);
      expect(JSON.stringify(certainty.body)).toContain(msg('errors.certainty_diagnosis_only'));
      const type = await add({ kind: 'sign', name: 'Redness', type: 'primary' });
      expect(type.status).toBe(400);
    });

    it('refuses a free-text finding without a name, and an unknown kind', async () => {
      expect((await add({ kind: 'symptom' })).status).toBe(400);
      expect((await add({ kind: 'nonsense', name: 'x' })).status).toBe(400);
    });
  });

  describe('catalogue link', () => {
    it('copies code, name and Arabic name from the entry and ignores what was sent', async () => {
      const entry = await item({ code: 'K04.01', name: 'Reversible pulpitis', name_ar: 'التهاب اللب القابل للعكس' });
      const res = await add({ catalog_item_id: entry.id, name: 'Something else', code: 'ZZZ', name_ar: 'شيء آخر' });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ catalog_item_id: entry.id, code: 'K04.01', name: 'Reversible pulpitis', name_ar: 'التهاب اللب القابل للعكس', kind: 'diagnosis' });
    });

    it('returns the chart mapping of the entry (drives Add to chart), and null for free text', async () => {
      const entry = await item({ code: 'K02.7', name: 'Dental root caries', name_ar: 'تسوس الجذر' });
      await prisma.clinicalCatalogItem.update({ where: { id: entry.id }, data: { dental_condition: 'root_caries' } });
      const linked = await add({ catalog_item_id: entry.id });
      expect(linked.body.data.catalog_item).toEqual({ dental_condition: 'root_caries', tooth_status: null });
      const free = await add({ name: 'Free text' });
      expect(free.body.data.catalog_item).toBeNull();
      const list = await request(app).get(`/api/v1/encounters/${encounterId}`).set(bearer(provider.token));
      const fromDetail = list.body.data.diagnoses.find((d: { id: string }) => d.id === linked.body.data.id);
      expect(fromDetail.catalog_item.dental_condition).toBe('root_caries');
    });

    it('refuses an inactive entry (400), another organisation entry (404) and a kind mismatch (400)', async () => {
      const inactive = await item({ code: 'K04.02', name: 'Old entry', name_ar: 'قديم', is_active: false });
      const refusedInactive = await add({ catalog_item_id: inactive.id });
      expect(refusedInactive.status).toBe(400);
      expect(refusedInactive.body.message).toBe(msg('errors.catalog_item_inactive'));

      const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other clinic' } });
      const foreign = await item({ name: 'Foreign', name_ar: 'أجنبي', organization_id: other.id });
      expect((await add({ catalog_item_id: foreign.id })).status).toBe(404);

      const symptom = await item({ kind: 'symptom', name: 'A symptom', name_ar: 'عرض' });
      const mismatch = await add({ kind: 'diagnosis', catalog_item_id: symptom.id });
      expect(mismatch.status).toBe(400);
      expect(mismatch.body.message).toBe(msg('errors.catalog_item_kind_mismatch'));
    });

    it('leaves a recorded finding unchanged when the catalogue entry is edited or deactivated afterwards (SC-006)', async () => {
      const entry = await item({ code: 'K02.52', name: 'Caries into dentin', name_ar: 'تسوس يصل للعاج' });
      const res = await add({ catalog_item_id: entry.id });
      await prisma.clinicalCatalogItem.update({ where: { id: entry.id }, data: { name: 'Renamed', name_ar: 'أعيدت تسميته', is_active: false } });
      const list = await request(app).get(`/api/v1/encounters/${encounterId}/diagnoses`).set(bearer(provider.token));
      const kept = list.body.data.find((d: { id: string }) => d.id === res.body.data.id);
      expect(kept).toMatchObject({ name: 'Caries into dentin', name_ar: 'تسوس يصل للعاج', code: 'K02.52' });
    });
  });

  describe('teeth', () => {
    it('stores the tooth numbers de-duplicated and refuses an invalid number (400)', async () => {
      const ok = await add({ name: 'Caries on two teeth', tooth_numbers: [3, 14, 3] });
      expect([...ok.body.data.tooth_numbers].sort((a: number, b: number) => a - b)).toEqual([3, 14]);
      expect((await add({ name: 'Bad tooth', tooth_numbers: [33] })).status).toBe(400);
      expect((await add({ name: 'Too many', tooth_numbers: Array.from({ length: 53 }, (_, i) => i + 1) })).status).toBe(400);
    });

    it('updates the teeth of an existing finding', async () => {
      const created = await add({ name: 'Movable teeth' });
      const res = await put(created.body.data.id, { tooth_numbers: [8, 9] });
      expect(res.status).toBe(200);
      expect([...res.body.data.tooth_numbers].sort((a: number, b: number) => a - b)).toEqual([8, 9]);
    });
  });

  describe('immutability on update', () => {
    it('refuses to change kind or catalogue link (400 finding_kind_immutable)', async () => {
      const entry = await item({ code: 'K05.10', name: 'Chronic gingivitis', name_ar: 'التهاب لثة مزمن' });
      const created = await add({ catalog_item_id: entry.id });
      const kind = await put(created.body.data.id, { kind: 'sign' });
      expect(kind.status).toBe(400);
      expect(kind.body.message).toBe(msg('errors.finding_kind_immutable'));
      const link = await put(created.body.data.id, { catalog_item_id: null });
      expect(link.status).toBe(400);
    });

    it('lets a free-text finding change its name, and locks the names of a catalogue finding', async () => {
      const free = await add({ name: 'Draft name' });
      const renamed = await put(free.body.data.id, { name: 'Final name', name_ar: 'الاسم النهائي' });
      expect(renamed.body.data).toMatchObject({ name: 'Final name', name_ar: 'الاسم النهائي' });

      const entry = await item({ code: 'K03.6', name: 'Deposits on teeth', name_ar: 'ترسبات على الأسنان' });
      const linked = await add({ catalog_item_id: entry.id });
      const locked = await put(linked.body.data.id, { name: 'Hacked' });
      expect(locked.status).toBe(400);
      expect(locked.body.message).toBe(msg('errors.finding_snapshot_locked'));
      const fine = await put(linked.body.data.id, { severity: 'mild', notes: 'Scaling planned' });
      expect(fine.status).toBe(200);
      expect(fine.body.data).toMatchObject({ severity: 'mild', name: 'Deposits on teeth' });
    });

    it('refuses certainty or type on a stored symptom (400)', async () => {
      const symptom = await add({ kind: 'symptom', name: 'Sensitivity' });
      expect((await put(symptom.body.data.id, { certainty: 'confirmed' })).status).toBe(400);
      expect((await put(symptom.body.data.id, { type: 'primary' })).status).toBe(400);
    });

    it('changes the role and certainty of a diagnosis', async () => {
      const created = await add({ name: 'Role change' });
      const res = await put(created.body.data.id, { type: 'primary', certainty: 'provisional' });
      expect(res.body.data).toMatchObject({ type: 'primary', certainty: 'provisional' });
    });
  });

  describe('patient timeline (FR-019)', () => {
    it('lists the diagnosis-kind findings, primary first, with an Arabic variant that falls back to English', async () => {
      const encounter = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: patientId, chief_complaint: 'Timeline visit' });
      const id = encounter.body.data.id as string;
      await add({ name: 'Secondary one', name_ar: 'ثانوي' }, id);
      await add({ name: 'Primary one', type: 'primary' }, id);
      await add({ kind: 'symptom', name: 'Ignored symptom' }, id);
      await add({ kind: 'chronic_condition', name: 'Ignored chronic' }, id);

      const timeline = await request(app).get(`/api/v1/patients/${patientId}/timeline?types=encounter`).set(bearer(await loginAs(app)));
      const item = timeline.body.data.items.find((i: { ref: { id: string } }) => i.ref.id === id);
      expect(item.title_params.diagnoses).toBe('Primary one, Secondary one');
      expect(item.title_params.diagnoses_ar).toBe('Primary one، ثانوي');
    });
  });

  describe('rules kept from the diagnosis routes', () => {
    it('answers 409 on a completed visit for create, update and delete', async () => {
      const encounter = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: patientId, chief_complaint: 'Closing' });
      const id = encounter.body.data.id as string;
      const before = await add({ name: 'Before completion' }, id);
      await request(app).post(`/api/v1/encounters/${id}/complete`).set(bearer(provider.token)).send();
      expect((await add({ kind: 'symptom', name: 'Too late' }, id)).status).toBe(409);
      expect((await put(before.body.data.id, { notes: 'x' })).status).toBe(409);
      expect((await request(app).delete(`/api/v1/diagnoses/${before.body.data.id}`).set(bearer(provider.token))).status).toBe(409);
    });

    it('soft-deletes, and audits the create with the kind', async () => {
      const created = await add({ kind: 'sign', name: 'Audited sign' });
      const audited = await waitForAudit({ entity_type: 'diagnosis', entity_id: created.body.data.id, action: 'create' });
      expect(audited).toBeTruthy();
      const removed = await request(app).delete(`/api/v1/diagnoses/${created.body.data.id}`).set(bearer(provider.token));
      expect(removed.status).toBe(200);
      const row = await prisma.diagnosis.findUniqueOrThrow({ where: { id: created.body.data.id } });
      expect(row.deleted_at).not.toBeNull();
    });
  });
});
