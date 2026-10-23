import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { createClinic } from '../setup/identity';
import * as specialtyService from '../../src/modules/specialty/specialty.service';
import { DERM_CATALOG_SEED, DERM_SERVICES } from '../../src/modules/derm/derm.seed';
import { createEncounter, createLesion, createProcedure, ensureDermatologyRow, seedDermContext, type DermContext } from './fixtures';

/** 038 (MVP v1.34 §27.1 DM3, §27.3 DM8): starter content per clinic holding the specialty; procedure settings. */
describe('dermatology starter content and procedure settings', () => {
  let ctx: DermContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedDermContext(app);
    await startAudit();
  });
  afterAll(disconnectDb);

  describe('starter content (DM3)', () => {
    it('gave the clinic the dermatology catalogue and services once', async () => {
      const seeded = await prisma.clinicalCatalogItem.count({ where: { organization_id: ctx.organizationId, seed_key: { startsWith: 'derm:' } } });
      expect(seeded).toBe(DERM_CATALOG_SEED.length);
      const services = await prisma.service.findMany({ where: { organization_id: ctx.organizationId, specialty: 'dermatology' } });
      expect(services).toHaveLength(DERM_SERVICES.length);
      expect(services.every((s) => Number(s.default_price) === 0 && s.name_ar)).toBe(true);
    });

    it('adds nothing a second time and keeps the clinic\'s edits', async () => {
      const service = await prisma.service.findFirstOrThrow({ where: { organization_id: ctx.organizationId, name: 'Cryotherapy' } });
      await prisma.service.update({ where: { id: service.id }, data: { default_price: 150, name_ar: 'تبريد' } });
      await specialtyService.seedHeldSpecialties(ctx.organizationId);
      expect(await prisma.service.count({ where: { organization_id: ctx.organizationId, specialty: 'dermatology' } })).toBe(DERM_SERVICES.length);
      expect(await prisma.service.findUniqueOrThrow({ where: { id: service.id } })).toMatchObject({ name_ar: 'تبريد' });
      expect(Number((await prisma.service.findUniqueOrThrow({ where: { id: service.id } })).default_price)).toBe(150);
    });

    it('gives a clinic without the specialty none of it, and seeds a clinic when the console assigns it', async () => {
      const other = await createClinic('Second Clinic');
      await specialtyService.seedHeldSpecialties(other.organizationId);
      expect(await prisma.clinicalCatalogItem.count({ where: { organization_id: other.organizationId, seed_key: { startsWith: 'derm:' } } })).toBe(0);
      expect(await prisma.service.count({ where: { organization_id: other.organizationId, specialty: 'dermatology' } })).toBe(0);

      const dermatology = await ensureDermatologyRow();
      const dentistry = await prisma.specialty.findUniqueOrThrow({ where: { slug: 'dentistry' } });
      const result = await specialtyService.setForOrganization(other.organizationId, [
        { specialty_id: dentistry.id, is_primary: true },
        { specialty_id: dermatology.id, is_primary: false },
      ]);
      expect(result.specialties.map((s: { slug: string }) => s.slug).sort()).toEqual(['dentistry', 'dermatology']);
      expect(await prisma.service.count({ where: { organization_id: other.organizationId, specialty: 'dermatology' } })).toBe(DERM_SERVICES.length);

      // The clinic's doctor now holds the module; removing the specialty keeps the records readable, refuses writes.
      const { token } = await createUserWithRoles(app, { ...other, roleId: other.roles.owner, userId: '' }, ['doctor']);
      const patient = await prisma.patient.create({ data: { branch_id: other.branchId, patient_number: 'P-2ND-1', first_name: 'Second', last_name: 'Clinic', phone: '+966500003777' } });
      expect((await createLesion(app, token, patient.id)).status).toBe(201);
      await specialtyService.setForOrganization(other.organizationId, [{ specialty_id: dentistry.id, is_primary: true }]);
      expect((await createLesion(app, token, patient.id)).status).toBe(403);
      const read = await request(app).get(`/api/v1/patients/${patient.id}/skin`).set(bearer(token));
      expect(read.status).toBe(200);
      expect(read.body.data.lesions).toHaveLength(1);
    });
  });

  describe('prints (DM10)', () => {
    it('records the lesion summary and the consent form as report events for dermatology readers only', async () => {
      for (const kind of ['skin_summary', 'photo_consent']) {
        const ok = await request(app).post('/api/v1/report-events').set(bearer(ctx.doctorToken)).send({ kind, patient_id: ctx.patientId, format: 'pdf' });
        expect(ok.status).toBeLessThan(300);
        const refused = await request(app).post('/api/v1/report-events').set(bearer(ctx.receptionistToken)).send({ kind, patient_id: ctx.patientId, format: 'pdf' });
        expect(refused.status).toBe(403);
      }
    });
  });

  describe('procedure settings (DM8)', () => {
    const put = (token: string, procedureId: string, body: Record<string, unknown>) =>
      request(app).put(`/api/v1/procedures/${procedureId}/derm-settings`).set(bearer(token)).send(body);

    it('saves laser settings with the treated lesions and reads them back, on the lesion too', async () => {
      const visit = await createEncounter(ctx);
      const procedure = await createProcedure(ctx, visit.id);
      const lesion = (await createLesion(app, ctx.doctorToken, ctx.patientId)).body.data;
      const res = await put(ctx.doctorToken, procedure.id, { kind: 'laser', settings: { device: 'Alexandrite', wavelength_nm: 755, fluence_j_cm2: 20, spot_mm: 12, pulses: 300 }, lesion_ids: [lesion.id] });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ kind: 'laser', settings: { wavelength_nm: 755 }, lesion_ids: [lesion.id] });
      expect(await waitForAudit({ entity_type: 'derm_procedure_settings', action: 'create' })).not.toBeNull();
      const got = await request(app).get(`/api/v1/procedures/${procedure.id}/derm-settings`).set(bearer(ctx.assistantToken));
      expect(got.body.data).toMatchObject({ kind: 'laser' });
      const detail = await request(app).get(`/api/v1/derm-lesions/${lesion.id}`).set(bearer(ctx.doctorToken));
      expect(detail.body.data.procedures[0]).toMatchObject({ procedure_id: procedure.id, kind: 'laser' });
      // A second save replaces the settings (one row per procedure).
      const again = await put(ctx.doctorToken, procedure.id, { kind: 'cryotherapy', settings: { cycles: 2, freeze_seconds: 10 } });
      expect(again.body.data).toMatchObject({ kind: 'cryotherapy', lesion_ids: [] });
      expect(await prisma.dermProcedureSettings.count({ where: { procedure_id: procedure.id } })).toBe(1);
    });

    it('refuses unknown or out-of-range settings, another patient\'s lesion and a cancelled procedure', async () => {
      const visit = await createEncounter(ctx);
      const procedure = await createProcedure(ctx, visit.id);
      expect((await put(ctx.doctorToken, procedure.id, { kind: 'laser', settings: { colour: 'red' } })).status).toBe(400);
      expect((await put(ctx.doctorToken, procedure.id, { kind: 'cryotherapy', settings: { cycles: 99 } })).status).toBe(400);
      expect((await put(ctx.doctorToken, procedure.id, { kind: 'cryotherapy', settings: { cycles: 1.5 } })).status).toBe(400);
      expect((await put(ctx.doctorToken, procedure.id, { kind: 'tattoo', settings: {} })).status).toBe(400);
      const foreign = (await createLesion(app, ctx.doctorToken, ctx.otherPatientId)).body.data;
      expect((await put(ctx.doctorToken, procedure.id, { kind: 'injection', settings: { product: 'Triamcinolone', units: 10 }, lesion_ids: [foreign.id] })).status).toBe(400);
      const cancelled = await createProcedure(ctx, visit.id, ctx.patientId, 'cancelled');
      expect((await put(ctx.doctorToken, cancelled.id, { kind: 'injection', settings: {} })).status).toBe(409);
      expect((await put(ctx.assistantToken, procedure.id, { kind: 'injection', settings: {} })).status).toBe(403);
    });
  });
});
