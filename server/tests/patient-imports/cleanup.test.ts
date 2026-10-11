import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { closePatientImportJobs, runCleanup } from '../../src/modules/patient-import/patient-import.queue';

/** 026 US5 (T048, FR-050): the hourly scheduler discards previews whose `expires_at` has passed. */
describe('patient-import cleanup', () => {
  let ctx: SeededContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });
  afterAll(async () => {
    await closePatientImportJobs();
    await disconnectDb();
  });

  it('discards an expired preview and leaves a fresh one alone', async () => {
    const expired = await prisma.patientImport.create({
      data: {
        organization_id: ctx.organizationId, branch_id: ctx.branchId, file_name: 'old.csv', status: 'previewed', total_rows: 1,
        created_by: ctx.userId, rows: [{ n: 2, group: 'ready', incomplete: false, values: {} }], expires_at: new Date(Date.now() - 1000),
      },
    });
    const fresh = await prisma.patientImport.create({
      data: {
        organization_id: ctx.organizationId, branch_id: ctx.branchId, file_name: 'new.csv', status: 'previewed', total_rows: 1,
        created_by: ctx.userId, rows: [], expires_at: new Date(Date.now() + 60_000),
      },
    });

    const result = await runCleanup(new Date());
    expect(result.discarded).toBe(1);

    const expiredAfter = await prisma.patientImport.findUniqueOrThrow({ where: { id: expired.id } });
    expect(expiredAfter.status).toBe('discarded');
    expect(expiredAfter.rows).toBeNull();
    expect(expiredAfter.expires_at).toBeNull();

    const freshAfter = await prisma.patientImport.findUniqueOrThrow({ where: { id: fresh.id } });
    expect(freshAfter.status).toBe('previewed');
  });

  it('does nothing when there is no expired preview', async () => {
    const result = await runCleanup(new Date());
    expect(result.discarded).toBe(0);
  });
});
