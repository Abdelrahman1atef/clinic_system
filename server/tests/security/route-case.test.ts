import request from 'supertest';
import app from '../../src/app';
import { resetDb, disconnectDb, prisma } from '../setup/db';
import { putFresh } from '../setup/fresh-put';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';

/**
 * Audit 2026-10-19 (AUD-01/02/03): Express 5 matched routes case-insensitively, while the audit planner, the platform
 * audit registry and the support-session deny list compared the path as written. `PUT /api/v1/Patients/:id` reached
 * the patient handler with no audit entry (and past the support-session deny list). Routing is now case-sensitive:
 * a path whose fixed segments are not written exactly as declared is not a route at all.
 */
describe('route case (audit AUD-01/02/03)', () => {
  let ctx: SeededContext;
  let token: string;
  let patientId: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    const created = await request(app)
      .post('/api/v1/patients')
      .set(bearer(token))
      .send({ branch_id: ctx.branchId, first_name: 'Route', last_name: 'Case', phone: '+966500002222', date_of_birth: '1990-01-01', gender: 'male' });
    expect(created.status).toBe(201);
    patientId = created.body.data.id;
  });
  afterAll(disconnectDb);

  it('refuses a mixed-case clinic path as an unknown route and changes nothing', async () => {
    const res = await request(app).put(`/api/v1/Patients/${patientId}`).set(bearer(token)).send({ city: 'Changed' });
    expect(res.status).toBe(404);
    const row = await prisma.patient.findUnique({ where: { id: patientId }, select: { city: true } });
    expect(row?.city).not.toBe('Changed');
  });

  it('refuses a mixed-case mount and a mixed-case sub-path', async () => {
    expect((await request(app).get(`/API/V1/patients/${patientId}`).set(bearer(token))).status).toBe(404);
    expect((await request(app).get(`/api/v1/patients/${patientId}/TIMELINE`).set(bearer(token))).status).toBe(404);
    expect((await request(app).post('/api/v1/Auth/login').send({ email: 'x@y.z', password: 'x' })).status).toBe(404);
  });

  it('refuses a mixed-case platform path', async () => {
    expect((await request(app).get('/api/v1/platform/Tenants')).status).toBe(404);
    expect((await request(app).get('/api/v1/Platform/tenants')).status).toBe(404);
  });

  it('still serves the exact path (sanity)', async () => {
    const res = await putFresh(app, `/api/v1/patients/${patientId}`, token, { city: 'Exact' });
    expect(res.status).toBe(200);
  });
});
