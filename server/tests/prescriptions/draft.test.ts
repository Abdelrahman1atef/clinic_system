import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { createClinic } from '../setup/identity';
import { msg } from '../setup/i18n';
import * as entitlementService from '../../src/modules/entitlement/entitlement.service';
import { API, createDraft, createVisit, draftWith, drugOf, seedRxContext, type RxContext } from './fixtures';

/**
 * 053 (MVP v1.51 §28 RX2–RX6, RX11, §21 Prescriptions 8–12): drafts in a visit — the window, who may write, the lines from the
 * catalogue or typed, the outright refusals, the edit at a version, the discard, the module gate and two clinics.
 */
describe('prescription drafts', () => {
  let ctx: RxContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedRxContext(app);
    await startAudit();
  });
  afterAll(disconnectDb);

  describe('the window (RX2)', () => {
    it('takes a draft in an open visit, filled from the catalogue entry', async () => {
      const { draft, drug } = await draftWith(app, ctx);
      expect(draft).toMatchObject({ status: 'draft', number: null, verification_code: null, in_window: true });
      expect(draft.items[0]).toMatchObject({
        position: 1, drug_catalog_item_id: drug.id, generic_name: 'Amoxicillin', form: 'capsule', strength: '500 mg', route: 'oral',
        safety_classes: ['penicillin', 'beta_lactam'], dose: 1, dose_unit: 'capsule', frequency: 'tid', duration_days: 5, quantity: 15, quantity_unit: 'capsule',
        substitution_allowed: true,
      });
      expect(draft.items[0].instructions_ar).toBeTruthy();
      expect(await waitForAudit({ entity_type: 'prescription', action: 'create', entity_id: draft.id })).not.toBeNull();
    });

    it('takes one in a visit completed today, and refuses one completed on an earlier day', async () => {
      const drug = await drugOf(ctx.organizationId, 'ibuprofen-400-tablet');
      const today = await createVisit(ctx, { status: 'completed', end_time: new Date() });
      expect((await createDraft(app, ctx.doctorToken, today.id, { items: [{ drug_catalog_item_id: drug.id }] })).status).toBe(201);
      const earlier = await createVisit(ctx, { status: 'completed', end_time: new Date(Date.now() - 36 * 60 * 60 * 1000) });
      const refused = await createDraft(app, ctx.doctorToken, earlier.id, { items: [{ drug_catalog_item_id: drug.id }] });
      expect(refused.status).toBe(409);
      expect(refused.body.message).toBe(msg('prescription.visit_closed'));
    });

    it('refuses a cancelled visit and takes a reopened one (In-progress again, §21 Prescriptions 8)', async () => {
      const cancelled = await createVisit(ctx, { status: 'cancelled' });
      expect((await createDraft(app, ctx.doctorToken, cancelled.id)).status).toBe(409);
      const reopened = await createVisit(ctx, { status: 'completed', end_time: new Date(Date.now() - 48 * 60 * 60 * 1000) });
      await prisma.encounter.update({ where: { id: reopened.id }, data: { status: 'in_progress', end_time: null, reopened_at: new Date() } });
      expect((await createDraft(app, ctx.doctorToken, reopened.id)).status).toBe(201);
    });
  });

  describe('who writes (RX3, §6 rule 35)', () => {
    it('lets Owner and Admin write on any visit, the Doctor on their own only (another doctor\'s visit is 404)', async () => {
      const visit = await createVisit(ctx);
      expect((await createDraft(app, ctx.ownerToken, visit.id)).status).toBe(201);
      expect((await createDraft(app, ctx.adminToken, visit.id)).status).toBe(201);
      const theirs = await createVisit(ctx, { provider_id: ctx.unlicensedUserId });
      expect((await createDraft(app, ctx.doctorToken, theirs.id)).status).toBe(404);
    });

    it('refuses the Assistant, the Receptionist and the Accountant (403)', async () => {
      const visit = await createVisit(ctx);
      for (const token of [ctx.assistantToken, ctx.receptionistToken, ctx.accountantToken]) expect((await createDraft(app, token, visit.id)).status).toBe(403);
    });

    it('answers 404 for a visit of a branch the doctor does not work in (§21 Prescriptions 12)', async () => {
      const other = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'North', code: 'NORTH' } });
      const visit = await createVisit(ctx, { branch_id: other.id });
      expect((await createDraft(app, ctx.doctorToken, visit.id)).status).toBe(404);
    });
  });

  describe('lines (RX6, RX11)', () => {
    it('takes a typed drug (name, form, dose, frequency, days) and computes its quantity', async () => {
      const visit = await createVisit(ctx);
      const res = await createDraft(app, ctx.doctorToken, visit.id, {
        items: [{ generic_name: 'Salt water rinse', form: 'mouthwash', route: 'oromucosal', dose: 10, dose_unit: 'ml', frequency: 'tid', duration_days: 5 }],
      });
      expect(res.status).toBe(201);
      expect(res.body.data.items[0]).toMatchObject({ drug_catalog_item_id: null, generic_name: 'Salt water rinse', safety_classes: [], quantity: 150, quantity_unit: 'ml' });
      expect(res.body.data.warnings.map((w: { key: string }) => w.key)).toContain('not_checked:1');
    });

    it('needs a name and a form for a typed drug, days unless a single dose, and a reason with PRN', async () => {
      const visit = await createVisit(ctx);
      const cases: Record<string, unknown>[] = [
        { generic_name: 'Something', dose: 1, dose_unit: 'tablet', frequency: 'bid', duration_days: 3 },
        { form: 'tablet', dose: 1, dose_unit: 'tablet', frequency: 'bid', duration_days: 3 },
        { generic_name: 'Something', form: 'tablet', dose: 1, dose_unit: 'tablet', frequency: 'bid' },
        { generic_name: 'Something', form: 'tablet', dose: 1, dose_unit: 'tablet', frequency: 'bid', duration_days: 3, prn: true },
      ];
      for (const item of cases) expect((await createDraft(app, ctx.doctorToken, visit.id, { items: [item] })).status).toBe(400);
      const stat = await createDraft(app, ctx.doctorToken, visit.id, { items: [{ generic_name: 'Something', form: 'tablet', dose: 2, dose_unit: 'tablet', frequency: 'stat' }] });
      expect(stat.status).toBe(201);
      expect(stat.body.data.items[0]).toMatchObject({ duration_days: null, quantity: 2 });
    });

    it('refuses a controlled or a switched-off entry, and a typed name of a controlled entry (D9, RX11)', async () => {
      const visit = await createVisit(ctx);
      const controlled = await prisma.drugCatalogItem.create({
        data: { organization_id: ctx.organizationId, generic_name: 'Tramadol', form: 'capsule', route: 'oral', strength: '50 mg', controlled: true, search_text: 'tramadol' },
      });
      const off = await prisma.drugCatalogItem.create({
        data: { organization_id: ctx.organizationId, generic_name: 'Old drug', form: 'tablet', route: 'oral', strength: '5 mg', is_active: false, search_text: 'old drug' },
      });
      expect((await createDraft(app, ctx.doctorToken, visit.id, { items: [{ drug_catalog_item_id: controlled.id }] })).status).toBe(400);
      expect((await createDraft(app, ctx.doctorToken, visit.id, { items: [{ drug_catalog_item_id: off.id, dose: 1, dose_unit: 'tablet', frequency: 'bid', duration_days: 2 }] })).status).toBe(400);
      const typed = await createDraft(app, ctx.doctorToken, visit.id, { items: [{ generic_name: 'tramadol', form: 'capsule', dose: 1, dose_unit: 'capsule', frequency: 'bid', duration_days: 2 }] });
      expect(typed.status).toBe(400);
      expect(JSON.stringify(typed.body.error)).toContain(msg('prescription.controlled_drug'));
    });

    it('holds at most ten lines', async () => {
      const visit = await createVisit(ctx);
      const drug = await drugOf(ctx.organizationId, 'paracetamol-500-tablet');
      expect((await createDraft(app, ctx.doctorToken, visit.id, { items: Array.from({ length: 11 }, () => ({ drug_catalog_item_id: drug.id })) })).status).toBe(400);
    });

    it('refuses a draft for an inactive or deceased patient (RX11)', async () => {
      const patient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-RX-DEAD', first_name: 'Gone', last_name: 'Patient', phone: '+966500004099', status: 'deceased' } });
      const visit = await createVisit(ctx, { patient_id: patient.id });
      const res = await createDraft(app, ctx.doctorToken, visit.id);
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(msg('prescription.patient_inactive'));
    });
  });

  describe('edit and discard (RX8)', () => {
    it('edits a draft at the version the editor saw; an older version is 409 stale_update', async () => {
      const { draft } = await draftWith(app, ctx);
      const ibuprofen = await drugOf(ctx.organizationId, 'ibuprofen-400-tablet');
      const ok = await request(app)
        .put(`${API}/prescriptions/${draft.id}`)
        .set(bearer(ctx.doctorToken))
        .send({ expected_updated_at: draft.updated_at, items: [{ drug_catalog_item_id: ibuprofen.id, dose: 1, dose_unit: 'tablet', frequency: 'q8h', duration_days: 3 }], notes: 'Soft diet' });
      expect(ok.status).toBe(200);
      expect(ok.body.data).toMatchObject({ notes: 'Soft diet', items: [{ generic_name: 'Ibuprofen', frequency: 'q8h', quantity: 9 }] });
      const stale = await request(app).put(`${API}/prescriptions/${draft.id}`).set(bearer(ctx.doctorToken)).send({ expected_updated_at: draft.updated_at, notes: 'Late' });
      expect(stale.status).toBe(409);
      expect(stale.body.message).toBe(msg('prescription.stale_update'));
    });

    it('discards a draft (soft): it reads as gone, the row stays', async () => {
      const { draft } = await draftWith(app, ctx);
      expect((await request(app).delete(`${API}/prescriptions/${draft.id}`).set(bearer(ctx.doctorToken))).status).toBe(200);
      expect((await request(app).get(`${API}/prescriptions/${draft.id}`).set(bearer(ctx.doctorToken))).status).toBe(404);
      expect((await prisma.prescription.findUniqueOrThrow({ where: { id: draft.id } })).deleted_at).not.toBeNull();
      expect(await waitForAudit({ entity_type: 'prescription', action: 'delete', entity_id: draft.id })).not.toBeNull();
    });
  });

  describe('the module and other clinics', () => {
    it('module off (global flag): reads still answer, writes 403 module_not_entitled (§21 Prescriptions 11)', async () => {
      const { visit } = await draftWith(app, ctx);
      await prisma.featureFlag.upsert({
        where: { key: 'core.prescriptions' },
        create: { key: 'core.prescriptions', description: 'test', description_ar: 'test', default_enabled: false },
        update: { default_enabled: false },
      });
      await entitlementService.bustAll();
      try {
        expect((await request(app).get(`${API}/encounters/${visit.id}/prescriptions`).set(bearer(ctx.doctorToken))).status).toBe(200);
        const refused = await createDraft(app, ctx.doctorToken, visit.id);
        expect(refused.status).toBe(403);
        // #115: the global flag is what is off here, so the sentence says switched off rather than naming the plan.
        expect(refused.body.message).toBe(msg('errors.module_switched_off'));
      } finally {
        await prisma.featureFlag.update({ where: { key: 'core.prescriptions' }, data: { default_enabled: true } });
        await entitlementService.bustAll();
      }
    });

    it('answers 404 to another clinic for every prescription and visit (SC-003)', async () => {
      const { visit, draft } = await draftWith(app, ctx);
      const other = await createClinic('Other Rx Clinic');
      const { token } = await createUserWithRoles(app, { ...other, roleId: other.roles.owner, userId: '' }, ['owner']);
      expect((await request(app).get(`${API}/prescriptions/${draft.id}`).set(bearer(token))).status).toBe(404);
      expect((await request(app).put(`${API}/prescriptions/${draft.id}`).set(bearer(token)).send({ expected_updated_at: draft.updated_at })).status).toBe(404);
      expect((await createDraft(app, token, visit.id)).status).toBe(404);
      expect((await request(app).get(`${API}/encounters/${visit.id}/prescriptions`).set(bearer(token))).status).toBe(404);
      expect((await request(app).get(`${API}/patients/${ctx.patientId}/prescriptions`).set(bearer(token))).status).toBe(404);
    });
  });
});
