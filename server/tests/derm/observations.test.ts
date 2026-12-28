import request from 'supertest';
import app from '../../src/app';
import { msg } from '../setup/i18n';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { createLesion, daysAgo, seedDermContext, today, uploadPhoto, type DermContext } from './fixtures';

/** 038 (MVP v1.34 §27.3 DM5, DM6): observations and the warning flag; photographs behind the photo consent. */
describe('dermatology observations and photographs', () => {
  let ctx: DermContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedDermContext(app);
    await startAudit();
  });
  afterAll(disconnectDb);

  const observe = (token: string, lesionId: string, body: Record<string, unknown>) =>
    request(app).post(`/api/v1/derm-lesions/${lesionId}/observations`).set(bearer(token)).send(body);

  describe('observations (DM5)', () => {
    it('flags warning signs on any one ABCDE answer and clears them on a later calm observation', async () => {
      const lesion = (await createLesion(app, ctx.doctorToken, ctx.patientId, { size_mm: 3 })).body.data;
      const first = await observe(ctx.doctorToken, lesion.id, { observed_on: daysAgo(30), asymmetry: 'yes', size_mm: 4 });
      expect(first.status).toBe(201);
      expect(first.body.data.lesion).toMatchObject({ warning_abcde: true, size_mm: 4 });
      const calm = await observe(ctx.doctorToken, lesion.id, { observed_on: today(), asymmetry: 'no', border_irregular: 'no', colour_varied: 'no', diameter_6mm: 'no', evolving: 'no', size_mm: 4 });
      expect(calm.body.data.lesion.warning_abcde).toBe(false);
      const skin = await request(app).get(`/api/v1/patients/${ctx.patientId}/skin`).set(bearer(ctx.doctorToken));
      const row = skin.body.data.lesions.find((l: { id: string }) => l.id === lesion.id);
      expect(row.latest_observation).toMatchObject({ observed_on: today(), asymmetry: 'no' });
    });

    it('treats a size of 6 mm or more as a warning sign', async () => {
      const lesion = (await createLesion(app, ctx.doctorToken, ctx.patientId, { size_mm: 3 })).body.data;
      const res = await observe(ctx.doctorToken, lesion.id, { observed_on: today(), size_mm: 6 });
      expect(res.body.data.lesion).toMatchObject({ warning_abcde: true, size_mm: 6 });
    });

    it('lets an older observation entered late change nothing on the lesion', async () => {
      const lesion = (await createLesion(app, ctx.doctorToken, ctx.patientId, { size_mm: 3 })).body.data;
      await observe(ctx.doctorToken, lesion.id, { observed_on: today(), evolving: 'no', size_mm: 3 });
      const late = await observe(ctx.doctorToken, lesion.id, { observed_on: daysAgo(60), evolving: 'yes', size_mm: 9 });
      expect(late.status).toBe(201);
      expect(late.body.data.lesion).toMatchObject({ warning_abcde: false, size_mm: 3 });
    });

    it('lets the assistant observe, refuses a future date and the receptionist', async () => {
      const lesion = (await createLesion(app, ctx.doctorToken, ctx.patientId)).body.data;
      expect((await observe(ctx.assistantToken, lesion.id, { observed_on: today() })).status).toBe(201);
      expect((await observe(ctx.doctorToken, lesion.id, { observed_on: '2999-01-01' })).status).toBe(400);
      expect((await observe(ctx.doctorToken, lesion.id, { observed_on: today(), asymmetry: 'maybe' })).status).toBe(400);
      expect((await observe(ctx.receptionistToken, lesion.id, { observed_on: today() })).status).toBe(403);
    });

    it('records the observation and the lesion\'s flag change in the audit log', async () => {
      const lesion = (await createLesion(app, ctx.doctorToken, ctx.patientId, { size_mm: 2 })).body.data;
      const res = await observe(ctx.doctorToken, lesion.id, { observed_on: today(), colour_varied: 'yes' });
      expect(await waitForAudit({ entity_type: 'derm_lesion_observation', entity_id: res.body.data.observation.id, action: 'create' })).not.toBeNull();
      expect(await waitForAudit({ entity_type: 'derm_lesion', entity_id: lesion.id, action: 'update' })).not.toBeNull();
    });

    it('keeps the clinical concern flag apart from the ABCDE flag (hub summary counts either)', async () => {
      const lesion = (await createLesion(app, ctx.doctorToken, ctx.otherPatientId)).body.data;
      await request(app).patch(`/api/v1/derm-lesions/${lesion.id}`).set(bearer(ctx.doctorToken)).send({ clinical_concern: true, expected_updated_at: lesion.updated_at });
      const calm = await observe(ctx.doctorToken, lesion.id, { observed_on: today(), asymmetry: 'no' });
      expect(calm.body.data.lesion).toMatchObject({ warning_abcde: false, clinical_concern: true });
      const summary = await request(app).get(`/api/v1/patients/${ctx.otherPatientId}/summary`).set(bearer(ctx.doctorToken));
      expect(summary.body.data.skin).toMatchObject({ active: 1, flagged: 1, open_biopsies: 0 });
      const reception = await request(app).get(`/api/v1/patients/${ctx.otherPatientId}/summary`).set(bearer(ctx.receptionistToken));
      expect(reception.body.data.skin).toBeUndefined();
    });
  });

  describe('photographs and consent (DM6)', () => {
    let lesionId: string;

    beforeAll(async () => {
      lesionId = (await createLesion(app, ctx.doctorToken, ctx.patientId)).body.data.id;
    });

    it('asks for a photo consent first', async () => {
      const res = await uploadPhoto(app, ctx.doctorToken, lesionId);
      expect(res.status).toBe(409);
      expect(await prisma.dermLesionPhoto.count({ where: { lesion_id: lesionId } })).toBe(0);
    });

    it('records a verbal consent when the uploader confirms it, then stores the photograph as a patient document', async () => {
      const res = await uploadPhoto(app, ctx.assistantToken, lesionId, { verbal_consent: 'true' });
      expect(res.status).toBe(201);
      expect(res.body.data.document).toMatchObject({ category: 'photo', patient_id: ctx.patientId });
      const consent = await prisma.dermPhotoConsent.findFirstOrThrow({ where: { patient_id: ctx.patientId } });
      expect(consent).toMatchObject({ verbal: true, clinical_record: true, teaching: false, publication: false, recorded_by: ctx.assistantUserId });
      expect(await waitForAudit({ entity_type: 'derm_lesion_photo', entity_id: res.body.data.photo.id, action: 'create' })).not.toBeNull();
      expect(await waitForAudit({ entity_type: 'document', entity_id: res.body.data.document.id, action: 'create' })).not.toBeNull();
      const docs = await request(app).get(`/api/v1/patients/${ctx.patientId}/documents`).set(bearer(ctx.doctorToken));
      expect(JSON.stringify(docs.body.data)).toContain(res.body.data.document.id);
      const detail = await request(app).get(`/api/v1/derm-lesions/${lesionId}`).set(bearer(ctx.doctorToken));
      expect(detail.body.data.photos).toHaveLength(1);
    });

    it('accepts a further photograph under the recorded consent and links it to an observation of the lesion', async () => {
      const obs = await observe(ctx.doctorToken, lesionId, { observed_on: today(), size_mm: 5 });
      const res = await uploadPhoto(app, ctx.doctorToken, lesionId, { observation_id: obs.body.data.observation.id });
      expect(res.status).toBe(201);
      expect(res.body.data.photo).toMatchObject({ observation_id: obs.body.data.observation.id, observed_on: today(), size_mm: 5 });
    });

    it('refuses a file that is not an image, and an observation of another lesion', async () => {
      const text = await uploadPhoto(app, ctx.doctorToken, lesionId, {}, Buffer.from('not an image at all'), 'note.txt');
      expect(text.status).toBe(400);
      const otherLesion = (await createLesion(app, ctx.doctorToken, ctx.patientId)).body.data.id;
      const obs = await observe(ctx.doctorToken, otherLesion, { observed_on: today() });
      expect((await uploadPhoto(app, ctx.doctorToken, lesionId, { observation_id: obs.body.data.observation.id })).status).toBe(400);
    });

    it('refuses the receptionist (no dermatology grant) and the accountant', async () => {
      expect((await uploadPhoto(app, ctx.receptionistToken, lesionId)).status).toBe(403);
      expect((await uploadPhoto(app, ctx.accountantToken, lesionId)).status).toBe(403);
    });

    it('blocks new photographs once the consent is withdrawn, even with a verbal confirmation', async () => {
      const list = await request(app).get(`/api/v1/patients/${ctx.patientId}/photo-consents`).set(bearer(ctx.doctorToken));
      const current = list.body.data[0];
      const withdrawn = await request(app).post(`/api/v1/derm-photo-consents/${current.id}/withdraw`).set(bearer(ctx.doctorToken)).send({ withdrawn_on: today() });
      expect(withdrawn.status).toBe(200);
      expect(withdrawn.body.data).toMatchObject({ withdrawn_on: today(), allows_photos: false });
      expect((await uploadPhoto(app, ctx.doctorToken, lesionId, { verbal_consent: 'true' })).status).toBe(409);
      expect((await request(app).post(`/api/v1/derm-photo-consents/${current.id}/withdraw`).set(bearer(ctx.doctorToken)).send({})).status).toBe(409);
      // A new written consent lets photographs in again.
      const again = await request(app).post(`/api/v1/patients/${ctx.patientId}/photo-consents`).set(bearer(ctx.doctorToken)).send({ clinical_record: true, teaching: true, publication: false, consented_on: today() });
      expect(again.status).toBe(201);
      expect((await uploadPhoto(app, ctx.doctorToken, lesionId)).status).toBe(201);
    });

    // Audit C4-15 (D11): a recorded refusal blocks photographs until a NEW consent is recorded - the verbal tick of the upload cannot override it.
    it('a recorded refusal blocks photographs even with the verbal tick, until a new consent (with who and when) is recorded', async () => {
      const patient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-REFUSE-1', first_name: 'Refuses', last_name: 'Photos', phone: '+966500099111' } });
      const lesion = (await createLesion(app, ctx.doctorToken, patient.id)).body.data.id as string;
      const refusal = await request(app).post(`/api/v1/patients/${patient.id}/photo-consents`).set(bearer(ctx.doctorToken)).send({ clinical_record: false, teaching: false, publication: false, consented_on: today() });
      expect(refusal.status).toBe(201);
      const ticked = await uploadPhoto(app, ctx.assistantToken, lesion, { verbal_consent: 'true' });
      expect(ticked.status).toBe(409);
      expect(ticked.body.message).toBe(msg('errors.photo_consent_refused'));
      expect(await prisma.dermPhotoConsent.count({ where: { patient_id: patient.id, verbal: true } })).toBe(0);
      expect((await uploadPhoto(app, ctx.doctorToken, lesion)).status).toBe(409);
      const again = await request(app).post(`/api/v1/patients/${patient.id}/photo-consents`).set(bearer(ctx.doctorToken)).send({ clinical_record: true, teaching: false, publication: false, consented_on: today(), verbal: true });
      expect(again.status).toBe(201);
      expect((await uploadPhoto(app, ctx.doctorToken, lesion)).status).toBe(201);
    });

    it('unlinks a photograph (lesion edit) and archives its document, still restorable', async () => {
      const detail = await request(app).get(`/api/v1/derm-lesions/${lesionId}`).set(bearer(ctx.doctorToken));
      const photo = detail.body.data.photos[0];
      expect((await request(app).delete(`/api/v1/derm-lesions/${lesionId}/photos/${photo.id}`).set(bearer(ctx.assistantToken))).status).toBe(403);
      const res = await request(app).delete(`/api/v1/derm-lesions/${lesionId}/photos/${photo.id}`).set(bearer(ctx.doctorToken));
      expect(res.status).toBe(200);
      expect(await prisma.dermLesionPhoto.findUnique({ where: { id: photo.id } })).toBeNull();
      expect((await prisma.document.findUniqueOrThrow({ where: { id: photo.document_id } })).archived_at).not.toBeNull();
    });

    it('validates the consent body', async () => {
      const bad = await request(app).post(`/api/v1/patients/${ctx.patientId}/photo-consents`).set(bearer(ctx.doctorToken)).send({ clinical_record: 'yes', teaching: false, publication: false, consented_on: today() });
      expect(bad.status).toBe(400);
      const future = await request(app).post(`/api/v1/patients/${ctx.patientId}/photo-consents`).set(bearer(ctx.doctorToken)).send({ clinical_record: true, teaching: false, publication: false, consented_on: '2999-01-01' });
      expect(future.status).toBe(400);
      expect((await request(app).post(`/api/v1/patients/${ctx.patientId}/photo-consents`).set(bearer(ctx.receptionistToken)).send({ clinical_record: true, teaching: false, publication: false, consented_on: today() })).status).toBe(403);
    });
  });
});
