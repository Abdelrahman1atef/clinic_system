import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, bearer, loginAs, type SeededContext } from '../setup/auth';
import { closePatientImportJobs } from '../../src/modules/patient-import/patient-import.queue';

/** 026 US5 (T048, §20, FR-043): only Owner/Admin hold `patients:import`; a foreign import id answers 404. */
describe('patient-import access (§20)', () => {
  let ctx: SeededContext;
  let ownerToken: string;
  let doctorToken: string;
  let receptionistToken: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    ownerToken = await loginAs(app);
    doctorToken = (await createUserWithRoles(app, ctx, ['doctor'])).token;
    receptionistToken = (await createUserWithRoles(app, ctx, ['receptionist'])).token;
  });
  afterAll(async () => {
    await closePatientImportJobs();
    await disconnectDb();
  });

  it('refuses a doctor and a receptionist', async () => {
    const doctorRes = await request(app).get('/api/v1/patient-imports').set(bearer(doctorToken));
    expect(doctorRes.status).toBe(403);
    const receptionistRes = await request(app).get('/api/v1/patient-imports').set(bearer(receptionistToken));
    expect(receptionistRes.status).toBe(403);
  });

  it('allows the owner to list', async () => {
    const res = await request(app).get('/api/v1/patient-imports').set(bearer(ownerToken));
    expect(res.status).toBe(200);
    expect(res.body.data.columns.length).toBeGreaterThan(0);
  });

  it('an admin also holds the permission', async () => {
    const { token } = await createUserWithRoles(app, ctx, ['admin']);
    const res = await request(app).get('/api/v1/patient-imports').set(bearer(token));
    expect(res.status).toBe(200);
  });

  it('404s an import id from another organisation', async () => {
    const other = await prisma.organization.create({ data: { name: 'Other Org', email: 'other2@test.clinic', phone: '+966500000333' } });
    const otherBranch = await prisma.branch.create({ data: { organization_id: other.id, name: 'Other', code: 'OTH2', is_main: true } });
    const otherUser = await prisma.user.create({
      data: { organization_id: other.id, branch_id: otherBranch.id, email: 'owner2@test.clinic', password_hash: 'x', first_name: 'O', last_name: 'U' },
    });
    const foreignImport = await prisma.patientImport.create({
      data: { organization_id: other.id, branch_id: otherBranch.id, file_name: 'f.csv', total_rows: 1, created_by: otherUser.id },
    });

    const res = await request(app).get(`/api/v1/patient-imports/${foreignImport.id}`).set(bearer(ownerToken));
    expect(res.status).toBe(404);
  });

  it('401s an anonymous caller', async () => {
    const res = await request(app).get('/api/v1/patient-imports');
    expect(res.status).toBe(401);
  });
});
