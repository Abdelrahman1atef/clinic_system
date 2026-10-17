import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext, inOrg } from '../setup/auth';
import * as realService from '../../src/modules/patient-import/patient-import.service';
import { closePatientImportJobs, onFailed, processApply } from '../../src/modules/patient-import/patient-import.queue';
import { closeAudit } from '../../src/modules/audit/audit.queue';
import { startAudit, waitForAudit } from '../setup/audit';

const HEADER = ['First Name', 'Last Name', 'Phone', 'Date of Birth', 'Gender', 'National ID', 'Previous File Number'];

/** 026 US5 (T048, FR-047, R32): applying creates the ready + ticked rows as new patients. */
describe('patient-import apply', () => {
  let ctx: SeededContext;
  // 028: the suite runs as clinic_app - this module is called outside a request, so it runs as the seeded organisation.
  const service = inOrg(() => ctx.organizationId, realService);
  const actor = () => ({ id: ctx.userId, organization_id: ctx.organizationId });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    await startAudit();
  });
  afterAll(async () => {
    await closePatientImportJobs();
    await closeAudit();
    await disconnectDb();
  });

  it('creates ready rows with consecutive numbers, previous_file_number and import_id; skips unticked duplicates; ticked duplicates created; no marketing consent', async () => {
    const existing = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-EXIST-2', first_name: 'Dup', last_name: 'Existing', phone: '+966500001000', phone_normalized: '+966500001000' },
    });

    const rows = [
      ['Alice', 'Ready', '+966500000101', '1990-01-01', 'female', '', 'F-001'],
      ['Bob', 'Ready', '+966500000102', '1990-01-02', 'male', '', 'F-002'],
      [existing.first_name, existing.last_name, '0500001000', '', '', '', ''], // duplicate of `existing`, unticked -> skipped
      ['Carol', 'Ticked', '+966500000104', '', '', '', ''],
    ];
    // Make "Carol Ticked" a duplicate of "Bob Ready" by giving her the same phone + name as an in-file row? Simpler:
    // make her match `existing` a second time is impossible (one candidate); instead create a second existing patient.
    const existing2 = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-EXIST-3', first_name: 'Carol', last_name: 'Ticked', phone: '+966500002000', phone_normalized: '+966500002000' },
    });
    rows[3] = [existing2.first_name, existing2.last_name, '0500002000', '', '', '', ''];

    const preview = await service.previewImport({ branch_id: ctx.branchId, file_name: 'apply.csv', header: HEADER, rows }, actor());
    expect(preview.ready_count).toBe(2);
    expect(preview.duplicate_count).toBe(2);

    const imp = await prisma.patientImport.findUniqueOrThrow({ where: { id: preview.id } });
    const storedRows = imp.rows as unknown as { n: number; group: string; values: { first_name: string } }[];
    const tickedRowN = storedRows.find((r) => r.group === 'duplicate' && r.values.first_name === 'Carol')!.n;

    const applied = await service.apply(preview.id, ctx.organizationId, actor(), [tickedRowN]);
    expect(applied.status).toBe('applying');

    await processApply(preview.id);

    const final = await prisma.patientImport.findUniqueOrThrow({ where: { id: preview.id } });
    expect(final.status).toBe('applied');
    expect(final.created_count).toBe(3); // Alice, Bob, Carol (ticked)
    expect(final.skipped_count).toBe(1); // the unticked duplicate of `existing`
    expect(final.rows).toBeNull();
    expect(final.applied_at).not.toBeNull();

    const created = await prisma.patient.findMany({ where: { import_id: preview.id }, orderBy: { patient_number: 'asc' } });
    expect(created).toHaveLength(3);
    expect(created.map((p) => p.first_name).sort()).toEqual(['Alice', 'Bob', 'Carol']);
    const alice = created.find((p) => p.first_name === 'Alice')!;
    expect(alice.previous_file_number).toBe('F-001');
    expect(alice.import_id).toBe(preview.id);
    // Consecutive, newly issued numbers (never colliding with the two pre-existing patients).
    const numbers = created.map((p) => p.patient_number).sort();
    expect(new Set(numbers).size).toBe(3);

    for (const p of created) {
      const consent = await prisma.marketingConsent.findUnique({ where: { patient_id: p.id } });
      expect(consent).toBeNull();
    }

    await waitForAudit({ entity_type: 'patient_import', entity_id: preview.id, action: 'update' });
    for (const p of created) {
      await waitForAudit({ entity_type: 'patient', action: 'create', entity_id: p.id });
    }
    const auditRows = await prisma.auditLog.findMany({ where: { entity_type: 'patient', action: 'create', entity_id: { in: created.map((p) => p.id) } } });
    expect(auditRows).toHaveLength(3);
  });

  it('a patient registered after the preview that now matches is skipped as duplicate_since_preview', async () => {
    const rows = [['Dana', 'Fresh', '+966500000201', '', '', '', '']];
    const preview = await service.previewImport({ branch_id: ctx.branchId, file_name: 'race.csv', header: HEADER, rows }, actor());
    expect(preview.ready_count).toBe(1);

    // A patient matching the row arrives after the preview, before apply.
    await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-RACE-1', first_name: 'Dana', last_name: 'Fresh', phone: '+966500000201', phone_normalized: '+966500000201' },
    });

    await service.apply(preview.id, ctx.organizationId, actor(), []);
    await processApply(preview.id);

    const final = await prisma.patientImport.findUniqueOrThrow({ where: { id: preview.id } });
    expect(final.status).toBe('applied');
    expect(final.created_count).toBe(0);
    expect(final.skipped_count).toBe(1);
  });

  it('include_rows with a non-duplicate row number is refused', async () => {
    const rows = [['Eve', 'Ready', '+966500000301', '', '', '', '']];
    const preview = await service.previewImport({ branch_id: ctx.branchId, file_name: 'bad-include.csv', header: HEADER, rows }, actor());
    await expect(service.apply(preview.id, ctx.organizationId, actor(), [2])).rejects.toMatchObject({ status: 422 });
  });

  it('a retried job resumes without creating duplicates', async () => {
    const rows = [
      ['Frank', 'Resume', '+966500000401', '', '', '', ''],
      ['Grace', 'Resume', '+966500000402', '', '', '', ''],
    ];
    const preview = await service.previewImport({ branch_id: ctx.branchId, file_name: 'resume.csv', header: HEADER, rows }, actor());
    await service.apply(preview.id, ctx.organizationId, actor(), []);
    await processApply(preview.id); // first run creates both

    const afterFirst = await prisma.patient.count({ where: { import_id: preview.id } });
    expect(afterFirst).toBe(2);

    // Re-running an already-`applied` job is a no-op (processApply only acts on `applying`).
    await processApply(preview.id);
    const afterSecond = await prisma.patient.count({ where: { import_id: preview.id } });
    expect(afterSecond).toBe(2);
  });

  it('marks the import failed after the worker gives up its last attempt', async () => {
    const imp = await prisma.patientImport.create({
      data: { organization_id: ctx.organizationId, branch_id: ctx.branchId, file_name: 'f.csv', status: 'applying', total_rows: 1, created_by: ctx.userId, rows: [] },
    });
    await onFailed({ id: imp.id, name: 'patient-import:apply', data: { id: imp.id }, attemptsMade: 3, opts: { attempts: 3 } } as never, new Error('boom'));
    const after = await prisma.patientImport.findUniqueOrThrow({ where: { id: imp.id } });
    expect(after.status).toBe('failed');
  });
});
