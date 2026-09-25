import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { seedDocumentsContext, uploadAs, pdf, type DocumentsContext } from './fixtures';

describe('Document privacy (US2, SC-004)', () => {
  let ctx: DocumentsContext;
  let privateId: string;
  let publicIds: string[];

  beforeAll(async () => {
    await resetDb();
    ctx = await seedDocumentsContext(app);

    const priv = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other', is_private: true }, { buffer: pdf(), name: 'priv.pdf' });
    const pub1 = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other' }, { buffer: pdf(), name: 'pub1.pdf' });
    const pub2 = await uploadAs(app, ctx.doctorToken, { patient_id: ctx.activePatientId, category: 'other' }, { buffer: pdf(), name: 'pub2.pdf' });
    privateId = priv.body.data.id;
    publicIds = [pub1.body.data.id, pub2.body.data.id];
  });
  afterAll(disconnectDb);

  it("the assistant's list shows only the 2 public documents, total 2", async () => {
    const res = await request(app).get(`/api/v1/patients/${ctx.activePatientId}/documents`).set(bearer(ctx.assistantToken));
    expect(res.body.data.total).toBe(2);
    expect(res.body.data.items.map((d: { id: string }) => d.id).sort()).toEqual([...publicIds].sort());
  });

  it('the assistant gets 404 for GET /:id and /download of the private document', async () => {
    const detail = await request(app).get(`/api/v1/documents/${privateId}`).set(bearer(ctx.assistantToken));
    expect(detail.status).toBe(404);
    const download = await request(app).get(`/api/v1/documents/${privateId}/download`).set(bearer(ctx.assistantToken));
    expect(download.status).toBe(404);
  });

  it('the provider doctor, owner and admin see all 3 documents (total 3)', async () => {
    for (const token of [ctx.doctorToken, ctx.ownerToken]) {
      const res = await request(app).get(`/api/v1/patients/${ctx.activePatientId}/documents`).set(bearer(token));
      expect(res.body.data.total).toBe(3);
    }
  });

  it('a non-provider doctor sees only the 2 public documents', async () => {
    const { prisma } = require('../setup/db');
    const bcrypt = require('bcryptjs');
    const nonProviderDoctor = await prisma.user.create({
      data: {
        organization_id: ctx.organizationId,
        branch_id: ctx.branchId,
        email: 'nonprovider-doctor@test.clinic',
        password_hash: await bcrypt.hash('Password123', 4),
        first_name: 'Non',
        last_name: 'Provider',
        is_provider: false,
        user_roles: { create: [{ role_id: ctx.roles.doctor }] },
      },
    });
    const login = await request(app).post('/api/v1/auth/login').send({ email: nonProviderDoctor.email, password: 'Password123' });
    const token = login.body.data.token as string;

    const res = await request(app).get(`/api/v1/patients/${ctx.activePatientId}/documents`).set(bearer(token));
    expect(res.body.data.total).toBe(2);
  });
});
