import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { jpeg, png, seedDocumentsContext, uploadAs, type DocumentsContext } from '../documents/fixtures';
import { useLimits } from './helpers';

/** 028 T044 (P36): documents and patient photos count in the plan's storage limit. */
describe('storage limit — documents and patient photos', () => {
  let docs: DocumentsContext;

  beforeAll(async () => {
    await resetDb();
    docs = await seedDocumentsContext(app);
  });
  afterAll(disconnectDb);

  it('refuses a document upload past the storage limit, leaving no row', async () => {
    const size = jpeg().length;
    await useLimits(docs.organizationId, { storage_bytes: size });
    const first = await uploadAs(app, docs.doctorToken, { patient_id: docs.activePatientId, category: 'other' }, { buffer: jpeg(), name: 'a.jpg' });
    expect(first.status).toBe(201);
    const second = await uploadAs(app, docs.doctorToken, { patient_id: docs.activePatientId, category: 'other' }, { buffer: jpeg(), name: 'b.jpg' });
    expect(second.status).toBe(403);
    expect(second.body.error).toMatchObject({ limit: 'storage_bytes', allowed: size, used: size });
    expect(await prisma.document.count({ where: { branch_id: docs.branchId } })).toBe(1);
  });

  it('counts a patient photo in storage', async () => {
    const size = png().length;
    await useLimits(docs.organizationId, { storage_bytes: jpeg().length + size - 1 });
    const photo = await request(app).post(`/api/v1/patients/${docs.activePatientId}/photo`).set(bearer(docs.ownerToken)).attach('file', png(), 'p.png');
    expect(photo.status).toBe(403);
    expect(photo.body.error.limit).toBe('storage_bytes');
    await useLimits(docs.organizationId, { storage_bytes: jpeg().length + size });
    const ok = await request(app).post(`/api/v1/patients/${docs.activePatientId}/photo`).set(bearer(docs.ownerToken)).attach('file', png(), 'p.png');
    expect(ok.status).toBe(200);
    expect((await prisma.patient.findUniqueOrThrow({ where: { id: docs.activePatientId } })).photo_bytes).toBe(size);
  });
});
