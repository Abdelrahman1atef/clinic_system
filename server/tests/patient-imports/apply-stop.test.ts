import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext, inOrg } from '../setup/auth';
import * as realService from '../../src/modules/patient-import/patient-import.service';
import * as repo from '../../src/modules/patient-import/patient-import.repository';
import { closePatientImportJobs, processApply } from '../../src/modules/patient-import/patient-import.queue';
import { closeAudit } from '../../src/modules/audit/audit.queue';
import { startAudit } from '../setup/audit';

const HEADER = ['First Name', 'Last Name', 'Phone', 'Date of Birth', 'Gender', 'National ID', 'Previous File Number'];

/**
 * Audit 2026-10-19 (AUD-15, research R32): a chunk's patients were committed in one transaction and the import's progress
 * saved in a second one. A worker stopping between the two left the chunk without results, and the retried job created
 * its patients again (the duplicate check leaves out this import's own patients). Both are now one transaction.
 */
describe('patient-import apply stopped mid-way (audit AUD-15)', () => {
  let ctx: SeededContext;
  const service = inOrg(() => ctx.organizationId, realService);
  const actor = () => ({ id: ctx.userId, organization_id: ctx.organizationId });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    await startAudit();
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    await closePatientImportJobs();
    await closeAudit();
    await disconnectDb();
  });

  it('creates each patient once when the worker stops right after a chunk committed and the job is retried', async () => {
    const rows = [
      ['Hana', 'Stop', '+966500000501', '', '', '', ''],
      ['Ibrahim', 'Stop', '+966500000502', '', '', '', ''],
    ];
    const preview = await service.previewImport({ branch_id: ctx.branchId, file_name: 'stop.csv', header: HEADER, rows }, actor());
    await service.apply(preview.id, ctx.organizationId, actor(), []);

    const real = repo.applyChunk as unknown as (...args: unknown[]) => Promise<unknown>;
    jest.spyOn(repo, 'applyChunk').mockImplementationOnce((async (...args: unknown[]) => {
      await real(...args);
      throw new Error('Worker stopped'); // the process dies right after the chunk's transaction committed
    }) as never);
    await expect(processApply(preview.id)).rejects.toThrow('Worker stopped');

    await processApply(preview.id); // the queue retries the job
    expect(await prisma.patient.count({ where: { import_id: preview.id } })).toBe(2);
    const final = await prisma.patientImport.findUniqueOrThrow({ where: { id: preview.id } });
    expect(final).toMatchObject({ status: 'applied', created_count: 2 });
  });
});
