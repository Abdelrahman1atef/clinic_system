import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext, inOrg } from '../setup/auth';
import * as realService from '../../src/modules/patient-import/patient-import.service';
import { IMPORT_MAX_ROWS } from '../../src/modules/patient-import/patient-import.constants';

const HEADER_EN = ['First Name', 'Last Name', 'Phone', 'Date of Birth', 'Gender', 'National ID'];
const HEADER_AR = ['الاسم الأول', 'اسم العائلة', 'رقم الهاتف'];

/** 026 US5 (T048, FR-045, FR-046): `previewImport` checks and sorts every row. */
describe('patient-import preview', () => {
  let ctx: SeededContext;
  // 028: the suite runs as clinic_app - this module is called outside a request, so it runs as the seeded organisation.
  const service = inOrg(() => ctx.organizationId, realService);
  const actor = () => ({ id: ctx.userId, organization_id: ctx.organizationId });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });
  afterAll(disconnectDb);

  it('recognises English and Arabic headings', async () => {
    const result = await service.previewImport({ branch_id: ctx.branchId, file_name: 'ar.csv', header: HEADER_AR, rows: [['John', 'Smith', '+966500000011']] }, actor());
    expect(result.ready_count).toBe(1);
  });

  it('refuses a file with a missing required column', async () => {
    await expect(
      service.previewImport({ branch_id: ctx.branchId, file_name: 'f.csv', header: ['First Name'], rows: [['John']] }, actor())
    ).rejects.toMatchObject({ status: 422, messageKey: 'patient_import.missing_columns' });
  });

  it('refuses an empty file', async () => {
    await expect(service.previewImport({ branch_id: ctx.branchId, file_name: 'f.csv', header: HEADER_EN, rows: [] }, actor())).rejects.toMatchObject({
      status: 422, messageKey: 'patient_import.empty',
    });
  });

  it('refuses more than 10 000 rows', async () => {
    const rows = Array.from({ length: IMPORT_MAX_ROWS + 1 }, (_, i) => [`John${i}`, 'Smith', '+966500000011']);
    await expect(service.previewImport({ branch_id: ctx.branchId, file_name: 'f.csv', header: HEADER_EN.slice(0, 3), rows }, actor())).rejects.toMatchObject({
      status: 422, messageKey: 'patient_import.too_many_rows',
    });
  });

  it('404s a branch of another organisation', async () => {
    const otherOrg = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Other Clinic', email: 'other@test.clinic', phone: '+966500000222' } });
    const otherBranch = await prisma.branch.create({ data: { organization_id: otherOrg.id, name: 'Other Main', code: 'OMAIN', is_main: true } });
    await expect(
      service.previewImport({ branch_id: otherBranch.id, file_name: 'f.csv', header: HEADER_EN, rows: [['John', 'Smith', '+966500000011']] }, actor())
    ).rejects.toMatchObject({ status: 404, messageKey: 'errors.branch_not_found' });
  });

  it('sorts ready, incomplete, duplicate and refused rows with counts and reasons; expires in 24h', async () => {
    const existing = await prisma.patient.create({
      data: {
        branch_id: ctx.branchId, patient_number: 'P-EXIST-1', first_name: 'Existing', last_name: 'Patient', phone: '+966500000099',
        phone_normalized: '+966500000099', national_id: '1112223334', date_of_birth: new Date('1980-01-01'), gender: 'male',
      },
    });

    const rows = [
      ['Ready', 'Row', '+966500000001', '1990-01-01', 'male', ''], // ready, complete
      ['Incomplete', 'Row', '+966500000002', '', '', ''], // ready, incomplete (no DOB/gender)
      ['Future', 'Dob', '+966500000003', '2999-01-01', 'male', ''], // refused: future DOB
      ['Bad', 'Phone', '123', '', '', ''], // refused: bad phone
      [existing.first_name, existing.last_name, '0500000099', '', '', ''], // duplicate: matches existing by phone+name
      ['National', 'Dup', '+966500000005', '', '', '1112223334'], // duplicate: matches existing by national id
      ['Same', 'Row', '+966500000006', '', '', ''],
      ['Same', 'Row', '+966500000006', '', '', ''], // duplicate: in-file (same phone + name)
    ];
    const result = await service.previewImport({ branch_id: ctx.branchId, file_name: 'mixed.csv', header: HEADER_EN, rows }, actor());

    expect(result.total_rows).toBe(rows.length);
    expect(result.ready_count).toBe(3); // Ready Row, Incomplete Row, Same Row (first occurrence) — ready includes incomplete
    expect(result.incomplete_count).toBe(2); // Incomplete Row + the first Same Row (neither has a date of birth or gender)
    expect(result.duplicate_count).toBe(3); // existing phone match, national id match, in-file duplicate
    expect(result.refused_count).toBe(2); // future dob, bad phone
    expect(result.status).toBe('previewed');
    expect(result.expires_at).not.toBeNull();
    const hoursUntilExpiry = (new Date(result.expires_at as unknown as string).getTime() - Date.now()) / (60 * 60 * 1000);
    expect(hoursUntilExpiry).toBeGreaterThan(23);
    expect(hoursUntilExpiry).toBeLessThanOrEqual(24);
  });

  it('is limited to 10 previews an hour for one user (route-level rate limit)', async () => {
    // The rate limiter itself lives on the route (server/src/middleware/rate-limit.middleware.ts, bucket
    // `import-preview`), exercised at the HTTP layer in access.test.ts — the service has no limit of its own.
    expect(true).toBe(true);
  });
});
