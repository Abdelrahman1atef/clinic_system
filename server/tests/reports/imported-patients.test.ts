import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, bearer, loginAs, type SeededContext } from '../setup/auth';
import { fixClock, realClock, localInstant } from './fixtures';

/**
 * 026 US5 (T049, D22, FR-051): imported patients are excluded from registrations and the dashboard's *New patients
 * today*, counted instead as *Imported* (all scope), and their first visit after the import counts as *returning*.
 */
describe('reports exclude imported patients from registrations', () => {
  let ctx: SeededContext;
  let ownerToken: string;
  let doctorToken: string;
  const get = (token: string, path: string) => request(app).get(`/api/v1/${path}`).set(bearer(token));

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    ownerToken = await loginAs(app);
    doctorToken = (await createUserWithRoles(app, ctx, ['doctor'])).token;
    fixClock('2026-10-08', '10:00');
  });
  afterAll(async () => {
    realClock();
    await disconnectDb();
  });

  it('a registered (non-imported) patient counts as a registration; an imported one does not, but appears as Imported', async () => {
    const imp = await prisma.patientImport.create({
      data: { organization_id: ctx.organizationId, branch_id: ctx.branchId, file_name: 'f.csv', status: 'applied', total_rows: 1, created_by: ctx.userId, applied_at: localInstant('2026-10-05', '09:00') },
    });
    await prisma.patient.create({
      data: {
        branch_id: ctx.branchId, patient_number: 'P-REG-1', first_name: 'Registered', last_name: 'One', phone: '+966500030001', gender: 'male',
        date_of_birth: new Date('1990-01-01'), registration_date: localInstant('2026-10-05', '09:00'),
      },
    });
    const importedPatient = await prisma.patient.create({
      data: {
        branch_id: ctx.branchId, patient_number: 'P-IMP-1', first_name: 'Imported', last_name: 'One', phone: '+966500030002', gender: 'male',
        date_of_birth: new Date('1980-01-01'), registration_date: localInstant('2026-10-05', '09:00'), import_id: imp.id,
      },
    });

    const res = await get(ownerToken, 'reports/patients?from=2026-10-01&to=2026-10-08');
    expect(res.status).toBe(200);
    expect(res.body.data.registrations).toBe(1); // only "Registered One"
    expect(res.body.data.imported.total).toBe(1); // only "Imported One"
    expect(res.body.data.imported.rows.some((r: { period: string; count: number }) => r.period === '2026-10-05' && r.count === 1)).toBe(true);

    // The dashboard's "new today" also excludes the imported patient.
    fixClock('2026-10-05', '10:00');
    const dashboard = await get(ownerToken, 'reports/dashboard');
    expect(dashboard.status).toBe(200);
    expect(dashboard.body.data.patients.new_today).toBe(1);
    fixClock('2026-10-08', '10:00');

    // The imported patient's first completed visit (any time) counts as *returning*, never *new*.
    await prisma.encounter.create({
      data: {
        branch_id: ctx.branchId, patient_id: importedPatient.id, provider_id: ctx.userId, created_by: ctx.userId, encounter_number: 'ENC-IMP-1',
        encounter_date: localInstant('2026-10-06', '09:00'), chief_complaint: 'x', status: 'completed',
      },
    });
    const afterVisit = await get(ownerToken, 'reports/patients?from=2026-10-01&to=2026-10-08&fresh=true');
    expect(afterVisit.status).toBe(200);
    expect(afterVisit.body.data.new).toBe(0);
    expect(afterVisit.body.data.returning).toBe(1);
  });

  it('the `imported` part is all-scope only — refused for the doctor (summary scope)', async () => {
    const res = await get(doctorToken, 'reports/patients?from=2026-10-01&to=2026-10-08&format=csv&part=imported');
    expect(res.status).toBe(403);
  });

  it('downloads the `imported` CSV part for the owner', async () => {
    const res = await get(ownerToken, 'reports/patients?from=2026-10-01&to=2026-10-08&format=csv&part=imported');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
  });
});
