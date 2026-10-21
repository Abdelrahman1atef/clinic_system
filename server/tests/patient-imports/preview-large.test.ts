import { resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext, inOrg } from '../setup/auth';
import * as realService from '../../src/modules/patient-import/patient-import.service';
import { closePatientImportJobs } from '../../src/modules/patient-import/patient-import.queue';

const HEADER = ['First Name', 'Last Name', 'Phone', 'Date of Birth', 'Gender', 'National ID', 'Previous File Number'];

/**
 * Audit 2026-10-19 (A3-2; MVP v1.21 §7 rule 15, 10 000 rows): the duplicate look-up of a preview bound every phone,
 * national id and name + date of birth of the file in one query — past Postgres's 32 767 bind parameters (about 6 500
 * rows with all three) the preview failed with a 500.
 */
describe('previewing a large import file (audit A3-2)', () => {
  let ctx: SeededContext;
  const service = inOrg(() => ctx.organizationId, realService);

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });
  afterAll(async () => {
    await closePatientImportJobs();
    await disconnectDb();
  });

  it('checks 9 000 rows with phone, date of birth and national id', async () => {
    const rows = Array.from({ length: 9000 }, (_, i) => {
      const n = String(i).padStart(5, '0');
      const day = String((i % 28) + 1).padStart(2, '0');
      return [`Name${n}`, `Family${n}`, `+96650${String(1000000 + i)}`, `1980-01-${day}`, 'female', `1${String(100000000 + i)}`, ''];
    });
    const preview = await service.previewImport({ branch_id: ctx.branchId, file_name: 'large.csv', header: HEADER, rows }, { id: ctx.userId, organization_id: ctx.organizationId });
    expect(preview.ready_count).toBe(9000);
  }, 120_000);
});
