import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { seedDocumentsContext, jpeg, type DocumentsContext } from './fixtures';

/**
 * Audit 2026-10-19 (A7-01): a multipart field named `category[4294967294]` became a sparse array of length 2³²−1 that the
 * validators walked for minutes, freezing the API for every clinic. Bracketed field names are now refused up front.
 */
describe('multipart field names (audit A7-01)', () => {
  let ctx: DocumentsContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedDocumentsContext(app);
  });
  afterAll(disconnectDb);

  it('refuses a bracketed field name with 400, quickly', async () => {
    const started = Date.now();
    const res = await request(app)
      .post('/api/v1/documents/upload')
      .set(bearer(ctx.doctorToken))
      .field('patient_id', ctx.activePatientId)
      .field('category[4294967294]', 'other')
      .attach('file', jpeg(), 'a.jpg');
    expect(res.status).toBe(400);
    expect(Date.now() - started).toBeLessThan(5000);
  }, 10000);

  it('still accepts repeated plain fields (tooth numbers)', async () => {
    const res = await request(app)
      .post('/api/v1/documents/upload')
      .set(bearer(ctx.doctorToken))
      .field('patient_id', ctx.activePatientId)
      .field('category', 'xray')
      .field('tooth_numbers', '3')
      .field('tooth_numbers', '14')
      .attach('file', jpeg(), 'a.jpg');
    expect(res.status).toBe(201);
    expect(res.body.data.tooth_numbers).toEqual([3, 14]);
  });
});
