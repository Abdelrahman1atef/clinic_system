import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext, inOrg } from '../setup/auth';
import * as realCoverageService from '../../src/modules/patient/patient.coverage.service';
import { parseDate } from '../../src/shared/time';

/** 022 research R5: `coverageOn(patientId, organizationId, day)` — half-open `valid_from <= day < valid_to`, newest first. */
describe('billing: coverage on a date', () => {
  let ctx: SeededContext;
  // 028: the suite runs as clinic_app - this module is called outside a request, so it runs as the seeded organisation.
  const coverageService = inOrg(() => ctx.organizationId, realCoverageService);
  let patientId: string;
  let companyId: string;

  const row = (valid_from: string, valid_to: string | null, extra: Record<string, unknown> = {}) =>
    prisma.patientCoverage.create({
      data: {
        patient_id: patientId, file_type: 'discount', discount_pct: 10, is_current: valid_to === null,
        valid_from: parseDate(valid_from), valid_to: valid_to ? parseDate(valid_to) : null, recorded_by: ctx.userId, ...extra,
      },
    });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    companyId = (await prisma.insuranceCompany.create({ data: { organization_id: ctx.organizationId, name: 'Cov Insurer' } })).id;
    patientId = (await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-COV-1', first_name: 'Cov', last_name: 'Erage', phone: '+966500009901' } })).id;
  });
  afterAll(disconnectDb);

  it('is null before any coverage was recorded', async () => {
    expect(await coverageService.coverageOn(patientId, ctx.organizationId, '2026-01-01')).toBeNull();
  });

  it('picks the row in force: valid_from inclusive, valid_to exclusive, open end still current', async () => {
    await row('2026-02-01', '2026-03-01', { file_type: 'insurance', discount_pct: null, insurance_company_id: companyId, card_expiry: parseDate('2026-02-20') });
    await row('2026-03-01', null, { discount_pct: 25 });
    expect(await coverageService.coverageOn(patientId, ctx.organizationId, '2026-01-31')).toBeNull();
    expect((await coverageService.coverageOn(patientId, ctx.organizationId, '2026-02-01'))?.file_type).toBe('insurance');
    expect((await coverageService.coverageOn(patientId, ctx.organizationId, '2026-02-28'))?.file_type).toBe('insurance');
    const onBoundary = await coverageService.coverageOn(patientId, ctx.organizationId, '2026-03-01');
    expect(onBoundary).toMatchObject({ file_type: 'discount', discount_pct: 25 });
    expect((await coverageService.coverageOn(patientId, ctx.organizationId, '2030-01-01'))?.discount_pct).toBe(25);
  });

  it('reports the card status on the asked day, not today', async () => {
    expect((await coverageService.coverageOn(patientId, ctx.organizationId, '2026-02-10'))?.status).toBe('expiring');
    expect((await coverageService.coverageOn(patientId, ctx.organizationId, '2026-02-25'))?.status).toBe('expired');
  });

  it('skips a same-day replacement row (valid_from = valid_to) and takes the newest of overlapping rows', async () => {
    await row('2026-04-01', '2026-04-01', { discount_pct: 99 });
    expect((await coverageService.coverageOn(patientId, ctx.organizationId, '2026-04-01'))?.discount_pct).toBe(25);
  });

  it('refuses another organisation patient with 404', async () => {
    await expect(coverageService.coverageOn(patientId, '00000000-0000-4000-8000-000000000000', '2026-03-01')).rejects.toMatchObject({ status: 404 });
  });
});
