import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, loginAs, seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { jpeg } from '../documents/fixtures';

/**
 * F1 (audit C3-19, historical fix A7-01): `tests/documents/field-names.test.ts` proves the bracketed-field-name refusal for the document
 * upload only. The patient-photo upload (shared/images.ts) and the clinical-import upload (clinical-exchange.upload.ts) are multer instances
 * of their own - each refuses `category[4294967294]` with a 400, quickly, while the same request with a plain field is still taken.
 */
describe('multipart field names on the other two upload routes (audit A7-01, C3-19)', () => {
  let ctx: SeededContext;
  let token: string;
  let patientId: string;

  const FHIR = Buffer.from(JSON.stringify({ resourceType: 'Bundle', type: 'collection', entry: [{ resource: { resourceType: 'Patient', name: [{ family: 'Patient', given: ['Target'] }] } }] }));

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-MP-1', first_name: 'Multi', last_name: 'Part', phone: '+966500009001' },
    });
    patientId = patient.id;
  });
  afterAll(disconnectDb);

  describe('POST /patients/:id/photo (shared/images.ts)', () => {
    it('refuses a bracketed field name with 400, quickly', async () => {
      const started = Date.now();
      const res = await request(app)
        .post(`/api/v1/patients/${patientId}/photo`)
        .set(bearer(token))
        .field('note[4294967294]', 'x')
        .attach('file', jpeg(), 'a.jpg');
      expect(res.status).toBe(400);
      expect(Date.now() - started).toBeLessThan(5000);
    }, 10000);

    it('takes the same photo with a plain extra field', async () => {
      const res = await request(app).post(`/api/v1/patients/${patientId}/photo`).set(bearer(token)).field('note', 'x').attach('file', jpeg(), 'a.jpg');
      expect(res.status).toBeLessThan(400);
    });
  });

  describe('POST /patients/:id/clinical-imports (clinical-exchange.upload.ts)', () => {
    it('refuses a bracketed field name with 400, quickly', async () => {
      const started = Date.now();
      const res = await request(app)
        .post(`/api/v1/patients/${patientId}/clinical-imports`)
        .set(bearer(token))
        .field('options[4294967294]', 'x')
        .attach('file', FHIR, 'import.json');
      expect(res.status).toBe(400);
      expect(Date.now() - started).toBeLessThan(5000);
    }, 10000);

    it('takes the same file with a plain extra field', async () => {
      const res = await request(app).post(`/api/v1/patients/${patientId}/clinical-imports`).set(bearer(token)).field('options', 'x').attach('file', FHIR, 'import.json');
      expect(res.status).toBe(201);
    });
  });
});
