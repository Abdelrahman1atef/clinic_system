import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, type SeededContext } from '../setup/auth';
import { seedProvider } from '../setup/scheduling';
import { msg } from '../setup/i18n';
import { CLINICAL_CATALOG_SEED } from '../../src/modules/clinical-catalog/clinical-catalog.seed';
import { missingForServices } from '../../src/modules/encounter/encounter.service';
import * as clinicalCatalogService from '../../src/modules/clinical-catalog/clinical-catalog.service';

type Refusal = { field: string; message: string };

/**
 * v1.63.10 (MVP §5, §9 rule 31, §21 Encounter 15-21; spec 064 User Story 4): with `Organization.services_need_record` on, a new service is refused until the visit has a chief
 * complaint, a sign or symptom and a diagnosis. Off by default; the two settings stack; the seeded sign "No signs or symptoms" is the explicit "nothing found".
 */
describe('064: no service before the consultation is recorded (MVP §9 rule 31)', () => {
  let ctx: SeededContext;
  let ownerToken: string;
  let doctor: { id: string; token: string };
  let seq = 0;

  const post = (token: string, path: string, body: object = {}) => request(app).post(`/api/v1/${path}`).set(bearer(token)).send(body);
  const put = (token: string, path: string, body: object) => request(app).put(`/api/v1/${path}`).set(bearer(token)).send(body);
  const get = (token: string, path: string) => request(app).get(`/api/v1/${path}`).set(bearer(token));
  const setting = (on: boolean) => prisma.organization.update({ where: { id: ctx.organizationId }, data: { services_need_record: on, services_need_diagnosis: false } });
  const refusals = (parts: string[]): Refusal[] =>
    parts.map((part) => ({ field: part === 'complaint' ? 'chief_complaint' : part, message: msg(`errors.record_missing_${part}`) }));

  /** A visit by the Doctor; `complaint` omitted = none written. */
  const visit = async (complaint?: string) => {
    seq += 1;
    const patient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: `P-REC-${seq}`, first_name: 'Rec', last_name: `Patient${seq}`, phone: `+9665000064${String(seq).padStart(2, '0')}` } });
    const res = await post(doctor.token, 'encounters', { patient_id: patient.id, ...(complaint ? { chief_complaint: complaint } : {}) });
    expect(res.status).toBe(201);
    return res.body.data.id as string;
  };
  const finding = async (encounterId: string, body: Record<string, unknown>) => {
    const res = await post(doctor.token, `encounters/${encounterId}/diagnoses`, body);
    expect(res.status).toBe(201);
    return res.body.data.id as string;
  };
  const addService = (encounterId: string, body: Record<string, unknown> = {}) => post(doctor.token, `encounters/${encounterId}/procedures`, { name: 'Scaling', unit_price: '80.00', ...body });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    ownerToken = await loginAs(app);
    doctor = await seedProvider(app, ctx, { schedule: false });
  });
  afterAll(disconnectDb);

  describe('the setting', () => {
    it('is off for a clinic that has not chosen it, and only the Owner changes it (Organization Write)', async () => {
      expect((await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } })).services_need_record).toBe(false);
      expect((await put(doctor.token, `organizations/${ctx.organizationId}`, { services_need_record: true })).status).toBe(403);
      expect((await put(ownerToken, `organizations/${ctx.organizationId}`, { services_need_record: 'sometimes' })).status).toBeGreaterThanOrEqual(400);
      expect((await put(ownerToken, `organizations/${ctx.organizationId}`, { services_need_record: true })).status).toBe(200);
      expect((await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } })).services_need_record).toBe(true);
      expect((await put(ownerToken, `organizations/${ctx.organizationId}`, { services_need_record: false })).status).toBe(200);
      expect((await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } })).services_need_record).toBe(false);
    });

    it('off: a service is added to a visit with nothing recorded, and the visit read carries no missing parts', async () => {
      await setting(false);
      const empty = await visit();
      expect((await addService(empty)).status).toBe(201);
      const read = await get(doctor.token, `encounters/${empty}`);
      expect(read.body.data).toMatchObject({ services_need_record: false, missing_for_services: [] });
    });
  });

  describe('on: what a service needs', () => {
    beforeAll(() => setting(true));

    it('a visit with nothing recorded names all three missing parts, and nothing is saved', async () => {
      const empty = await visit();
      const res = await addService(empty);
      expect(res.status).toBe(400);
      expect(res.body.error).toEqual(refusals(['complaint', 'signs_symptoms', 'diagnosis']));
      expect(await prisma.procedure.count({ where: { encounter_id: empty } })).toBe(0);
      const read = await get(doctor.token, `encounters/${empty}`);
      expect(read.body.data).toMatchObject({ services_need_record: true, missing_for_services: ['complaint', 'signs_symptoms', 'diagnosis'] });
    });

    it('each part is checked on its own: complaint, then a sign or symptom, then a diagnosis', async () => {
      const id = await visit('Pain on the lower right');
      expect((await addService(id)).body.error).toEqual(refusals(['signs_symptoms', 'diagnosis']));
      await finding(id, { name: 'Pain on chewing', kind: 'symptom' });
      expect((await addService(id)).body.error).toEqual(refusals(['diagnosis']));
      expect((await get(doctor.token, `encounters/${id}`)).body.data.missing_for_services).toEqual(['diagnosis']);
      await finding(id, { name: 'Irreversible pulpitis', kind: 'diagnosis' });
      expect((await addService(id)).status).toBe(201);
      expect((await get(doctor.token, `encounters/${id}`)).body.data.missing_for_services).toEqual([]);
    });

    it('a blank complaint does not count, and a chronic condition is not a diagnosis', async () => {
      const id = await visit('   ');
      await finding(id, { name: 'Swelling', kind: 'sign' });
      await finding(id, { name: 'Diabetes', kind: 'chronic_condition' });
      expect((await addService(id)).body.error).toEqual(refusals(['complaint', 'diagnosis']));
    });

    it('a sign alone satisfies the sign-or-symptom part, and the seeded "No signs or symptoms" is that sign for a routine visit', async () => {
      await clinicalCatalogService.seedOrganization(ctx.organizationId);
      const none = await prisma.clinicalCatalogItem.findFirstOrThrow({ where: { organization_id: ctx.organizationId, seed_key: 'local:none-found' } });
      expect(none).toMatchObject({ kind: 'sign', name: 'No signs or symptoms', name_ar: 'لا توجد علامات أو أعراض' });
      const id = await visit('Routine cleaning');
      await finding(id, { catalog_item_id: none.id, kind: 'sign' });
      await finding(id, { name: 'Calculus', kind: 'diagnosis' });
      expect((await addService(id)).status).toBe(201);
      // seeding again changes nothing (insert-only)
      await clinicalCatalogService.seedOrganization(ctx.organizationId);
      expect(await prisma.clinicalCatalogItem.count({ where: { organization_id: ctx.organizationId, seed_key: 'local:none-found' } })).toBe(1);
    });

    it('gates only the creation: after the services exist, removing the sign, editing and cancelling a service are not refused', async () => {
      const id = await visit('Pain');
      const sign = await finding(id, { name: 'Cavity', kind: 'sign' });
      await finding(id, { name: 'Caries', kind: 'diagnosis' });
      const made = await addService(id);
      expect(made.status).toBe(201);
      expect((await request(app).delete(`/api/v1/diagnoses/${sign}`).set(bearer(doctor.token))).status).toBe(200);
      expect((await put(doctor.token, `procedures/${made.body.data.id}`, { notes: 'Done' })).status).toBe(200);
      expect((await put(doctor.token, `procedures/${made.body.data.id}`, { status: 'cancelled' })).status).toBe(200);
      // a new one is refused again: the sign is gone
      expect((await addService(id)).body.error).toEqual(refusals(['signs_symptoms']));
    });

    it('a service on several teeth is refused as a whole while the record is incomplete (each per-tooth save is refused the same)', async () => {
      const id = await visit();
      for (const tooth of [11, 12]) expect((await addService(id, { tooth_number: tooth, quantity: 1 })).status).toBe(400);
      expect(await prisma.procedure.count({ where: { encounter_id: id } })).toBe(0);
    });

    it('stacks with Services need a diagnosis: the record first, then the link to a diagnosis', async () => {
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { services_need_record: true, services_need_diagnosis: true } });
      const id = await visit('Pain');
      expect((await addService(id)).body.error).toEqual(refusals(['signs_symptoms', 'diagnosis']));
      await finding(id, { name: 'Pain', kind: 'symptom' });
      const dx = await finding(id, { name: 'Pulpitis', kind: 'diagnosis' });
      const unlinked = await addService(id);
      expect(unlinked.status).toBe(400);
      expect(unlinked.body.error).toEqual([{ field: 'diagnosis_id', message: msg('errors.procedure_diagnosis_required') }]);
      expect((await addService(id, { diagnosis_id: dx })).status).toBe(201);
      await prisma.organization.update({ where: { id: ctx.organizationId }, data: { services_need_diagnosis: false } });
    });

    it('older services stay when the setting is turned on later: only a new service is refused', async () => {
      await setting(false);
      const id = await visit();
      const old = await addService(id);
      expect(old.status).toBe(201);
      await setting(true);
      expect((await put(doctor.token, `procedures/${old.body.data.id}`, { notes: 'Still editable' })).status).toBe(200);
      expect((await addService(id)).status).toBe(400);
    });
  });

  describe('the pure rule and the seed', () => {
    it('missingForServices reads the three parts the same way the write does', () => {
      expect(missingForServices({ chief_complaint: null, diagnoses: [] })).toEqual(['complaint', 'signs_symptoms', 'diagnosis']);
      expect(missingForServices({ chief_complaint: ' pain ', diagnoses: [{ kind: 'sign' }, { kind: 'diagnosis' }] })).toEqual([]);
      expect(missingForServices({ chief_complaint: 'x', diagnoses: [{ kind: 'chronic_condition' }, { kind: 'symptom' }] })).toEqual(['diagnosis']);
    });

    it('the catalogue seed carries one bilingual sign "No signs or symptoms"', () => {
      const entries = CLINICAL_CATALOG_SEED.filter((e) => e.seed_key === 'local:none-found');
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({ kind: 'sign', code_system: 'local', code: null, name: 'No signs or symptoms', name_ar: 'لا توجد علامات أو أعراض' });
    });
  });
});
