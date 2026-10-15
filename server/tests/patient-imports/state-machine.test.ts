import type { Prisma } from '@prisma/client';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext, inOrg } from '../setup/auth';
import * as realService from '../../src/modules/patient-import/patient-import.service';
import { closePatientImportJobs } from '../../src/modules/patient-import/patient-import.queue';

/**
 * 026 US5 (T048, data-model.md state diagram): every valid `PatientImportStatus` transition this module drives
 * (`discard`, `apply`, `undo`) and every other one refused with 409 `patient_import.invalid_status` /
 * `patient_import.undo_not_allowed`.
 */
describe('patient-import state machine', () => {
  let ctx: SeededContext;
  // 028: the suite runs as clinic_app - this module is called outside a request, so it runs as the seeded organisation.
  const service = inOrg(() => ctx.organizationId, realService);

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });
  afterAll(async () => {
    await closePatientImportJobs();
    await disconnectDb();
  });

  const makeImport = (over: Partial<Prisma.PatientImportUncheckedCreateInput> = {}) =>
    prisma.patientImport.create({
      data: {
        organization_id: ctx.organizationId, branch_id: ctx.branchId, file_name: 'f.csv', total_rows: 1, created_by: ctx.userId, ...over,
      },
    });

  describe('discard', () => {
    it('previewed -> discarded succeeds', async () => {
      const imp = await makeImport({ status: 'previewed', expires_at: new Date(Date.now() + 1000) });
      const result = await service.discard(imp.id, ctx.organizationId);
      expect(result.status).toBe('discarded');
    });

    it.each(['applying', 'applied', 'discarded', 'undone', 'failed'] as const)('%s -> discarded is refused', async (status) => {
      const imp = await makeImport({ status });
      await expect(service.discard(imp.id, ctx.organizationId)).rejects.toMatchObject({ status: 409, messageKey: 'patient_import.invalid_status' });
    });
  });

  describe('apply', () => {
    it('previewed -> applying succeeds', async () => {
      const imp = await makeImport({ status: 'previewed', expires_at: new Date(Date.now() + 1000), rows: [] });
      const result = await service.apply(imp.id, ctx.organizationId, { id: ctx.userId, organization_id: ctx.organizationId }, []);
      expect(result.status).toBe('applying');
    });

    it('an expired previewed import is refused', async () => {
      const imp = await makeImport({ status: 'previewed', expires_at: new Date(Date.now() - 1000), rows: [] });
      await expect(service.apply(imp.id, ctx.organizationId, { id: ctx.userId, organization_id: ctx.organizationId }, [])).rejects.toMatchObject({
        status: 409, messageKey: 'patient_import.expired',
      });
    });

    it.each(['applying', 'applied', 'discarded', 'undone', 'failed'] as const)('%s -> applying is refused', async (status) => {
      const imp = await makeImport({ status });
      await expect(service.apply(imp.id, ctx.organizationId, { id: ctx.userId, organization_id: ctx.organizationId }, [])).rejects.toMatchObject({
        status: 409, messageKey: 'patient_import.invalid_status',
      });
    });
  });

  describe('undo', () => {
    it('applied -> undone succeeds (within the window, no imported patients)', async () => {
      const imp = await makeImport({ status: 'applied', applied_at: new Date(), applied_by: ctx.userId });
      const result = await service.undo(imp.id, ctx.organizationId, { id: ctx.userId, organization_id: ctx.organizationId });
      expect(result.import.status).toBe('undone');
    });

    it('failed -> undone succeeds within 30 days of creation', async () => {
      const imp = await makeImport({ status: 'failed' });
      const result = await service.undo(imp.id, ctx.organizationId, { id: ctx.userId, organization_id: ctx.organizationId });
      expect(result.import.status).toBe('undone');
    });

    it.each(['previewed', 'applying', 'discarded', 'undone'] as const)('%s -> undone is refused', async (status) => {
      const imp = await makeImport({ status, applied_at: status === 'undone' ? new Date() : null, undone_at: status === 'undone' ? new Date() : null });
      await expect(service.undo(imp.id, ctx.organizationId, { id: ctx.userId, organization_id: ctx.organizationId })).rejects.toMatchObject({
        status: 409, messageKey: 'patient_import.undo_not_allowed',
      });
    });

    it('a second undo is refused', async () => {
      const imp = await makeImport({ status: 'applied', applied_at: new Date(), applied_by: ctx.userId, undone_at: new Date(), undone_by: ctx.userId });
      await expect(service.undo(imp.id, ctx.organizationId, { id: ctx.userId, organization_id: ctx.organizationId })).rejects.toMatchObject({
        status: 409, messageKey: 'patient_import.undo_not_allowed',
      });
    });

    it('an applied import past 30 days is refused', async () => {
      const imp = await makeImport({ status: 'applied', applied_at: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000), applied_by: ctx.userId });
      await expect(service.undo(imp.id, ctx.organizationId, { id: ctx.userId, organization_id: ctx.organizationId })).rejects.toMatchObject({
        status: 409, messageKey: 'patient_import.undo_not_allowed',
      });
    });
  });
});
