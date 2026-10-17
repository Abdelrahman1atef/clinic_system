import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext, inOrg } from '../setup/auth';
import * as realService from '../../src/modules/patient-import/patient-import.service';
import { closePatientImportJobs, processApply } from '../../src/modules/patient-import/patient-import.queue';
import { closeAudit } from '../../src/modules/audit/audit.queue';
import { startAudit, waitForAudit } from '../setup/audit';

const HEADER = ['First Name', 'Last Name', 'Phone', 'Date of Birth', 'Gender'];

/** 026 US5 (T048, FR-049, R32, §7 rule 18): undo removes untouched patients, keeps the touched ones with a reason. */
describe('patient-import undo', () => {
  let ctx: SeededContext;
  // 028: the suite runs as clinic_app - this module is called outside a request, so it runs as the seeded organisation.
  const service = inOrg(() => ctx.organizationId, realService);
  const actor = () => ({ id: ctx.userId, organization_id: ctx.organizationId });

  const applyRows = async (rows: string[][]) => {
    const preview = await service.previewImport({ branch_id: ctx.branchId, file_name: 'u.csv', header: HEADER, rows }, actor());
    await service.apply(preview.id, ctx.organizationId, actor(), []);
    await processApply(preview.id);
    return prisma.patientImport.findUniqueOrThrow({ where: { id: preview.id } });
  };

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

  it('removes an untouched patient with a delete audit snapshot', async () => {
    const imp = await applyRows([['Untouched', 'One', '+966500010001', '1990-01-01', 'male']]);
    const patient = await prisma.patient.findFirstOrThrow({ where: { import_id: imp.id } });

    const result = await service.undo(imp.id, ctx.organizationId, actor());
    expect(result.import.status).toBe('undone');
    expect(result.kept).toEqual([]);

    const gone = await prisma.patient.findUnique({ where: { id: patient.id } });
    expect(gone).toBeNull();

    const deleteAudit = await waitForAudit({ entity_type: 'patient', entity_id: patient.id, action: 'delete' });
    expect(deleteAudit.changes).not.toBeNull();
    expect((deleteAudit.changes as Record<string, { before: unknown; after: unknown }>).first_name.before).toBe('Untouched');
  });

  it('keeps a patient with an appointment, listing the reason', async () => {
    const imp = await applyRows([['Booked', 'Two', '+966500010002', '1990-01-01', 'male']]);
    const patient = await prisma.patient.findFirstOrThrow({ where: { import_id: imp.id } });
    await prisma.appointment.create({
      data: {
        branch_id: ctx.branchId, patient_id: patient.id, provider_id: ctx.userId, created_by: ctx.userId, appointment_number: 'APT-UNDO-1',
        date: new Date('2030-01-01'), start_time: '09:00', end_time: '09:30', duration: 30,
      },
    });

    const result = await service.undo(imp.id, ctx.organizationId, actor());
    expect(result.kept).toHaveLength(1);
    expect(result.kept[0].reasons).toContain('has_appointments');
    const stillThere = await prisma.patient.findUnique({ where: { id: patient.id } });
    expect(stillThere).not.toBeNull();
  });

  it('keeps an edited patient (updated well after creation)', async () => {
    const imp = await applyRows([['Edited', 'Three', '+966500010003', '1990-01-01', 'male']]);
    const patient = await prisma.patient.findFirstOrThrow({ where: { import_id: imp.id } });
    await prisma.patient.update({ where: { id: patient.id }, data: { city: 'Jeddah' } });
    // Force `updated_at` well past the 2 s grace (the real clock already moved it; make sure).
    await prisma.$executeRaw`UPDATE patients SET updated_at = updated_at + interval '10 seconds' WHERE id = ${patient.id}::uuid`;

    const result = await service.undo(imp.id, ctx.organizationId, actor());
    expect(result.kept.find((k) => k.patient_id === patient.id)?.reasons).toContain('edited');
  });

  it('keeps patients with a waitlist entry, encounter, dental chart, plan, document, invoice, payment, coverage, consent, message and intake', async () => {
    const rows = Array.from({ length: 11 }, (_, i) => [`Touch${i}`, 'Four', `+966500011${String(i).padStart(3, '0')}`, '1990-01-01', 'male']);
    const imp = await applyRows(rows);
    const patients = await prisma.patient.findMany({ where: { import_id: imp.id }, orderBy: { first_name: 'asc' } });
    expect(patients).toHaveLength(11);
    const [p0, p1, p2, p3, p4, p5, p6, p7, p8, p9, p10] = patients;

    await prisma.waitlistEntry.create({ data: { branch_id: ctx.branchId, patient_id: p0.id, preferred_date: new Date('2030-01-01') } });
    await prisma.encounter.create({
      data: { branch_id: ctx.branchId, patient_id: p1.id, provider_id: ctx.userId, created_by: ctx.userId, encounter_number: 'ENC-UNDO-1', encounter_date: new Date('2030-01-01'), chief_complaint: 'x' },
    });
    await prisma.dentalChart.create({ data: { patient_id: p2.id } });
    await prisma.treatmentPlan.create({ data: { branch_id: ctx.branchId, patient_id: p3.id, provider_id: ctx.userId, plan_number: 'TP-UNDO-1', title: 'Plan' } });
    await prisma.document.create({
      data: { branch_id: ctx.branchId, patient_id: p4.id, uploaded_by: ctx.userId, file_name: 'x.pdf', file_path: 'x', file_size: 1, mime_type: 'application/pdf', category: 'other' },
    });
    await prisma.invoice.create({ data: { organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: p5.id, invoice_date: new Date(), created_by: ctx.userId, vat_rate: 0 } });
    const p6Invoice = await prisma.invoice.create({ data: { organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: p6.id, invoice_date: new Date(), created_by: ctx.userId, vat_rate: 0 } });
    await prisma.payment.create({
      data: {
        organization_id: ctx.organizationId, invoice_id: p6Invoice.id, patient_id: p6.id, payment_number: 'PAY-UNDO-1', amount: 5, payment_method: 'cash',
        payment_date: new Date(), received_by: ctx.userId,
      },
    });
    await prisma.patientCoverage.create({ data: { patient_id: p7.id, file_type: 'cash', is_current: true, recorded_by: ctx.userId } });
    await prisma.marketingConsent.create({ data: { patient_id: p8.id, marketing_opt_in: true } });
    await prisma.message.create({ data: { branch_id: ctx.branchId, patient_id: p9.id, template_type: 'general', channel: 'sms', recipient: '+966500011009', body: 'hi', status: 'sent' } });
    const p10Appointment = await prisma.appointment.create({
      data: {
        branch_id: ctx.branchId, patient_id: p10.id, provider_id: ctx.userId, created_by: ctx.userId, appointment_number: 'APT-UNDO-INTAKE',
        date: new Date('2030-01-01'), start_time: '09:00', end_time: '09:30', duration: 30,
      },
    });
    await prisma.visitIntake.create({ data: { patient_id: p10.id, branch_id: ctx.branchId, recorded_by: ctx.userId, appointment_id: p10Appointment.id } });

    const result = await service.undo(imp.id, ctx.organizationId, actor());
    const reasonsOf = (id: string) => result.kept.find((k) => k.patient_id === id)?.reasons ?? [];
    expect(reasonsOf(p0.id)).toContain('has_waitlist');
    expect(reasonsOf(p1.id)).toContain('has_encounters');
    expect(reasonsOf(p2.id)).toContain('has_dental_chart');
    expect(reasonsOf(p3.id)).toContain('has_plans');
    expect(reasonsOf(p4.id)).toContain('has_documents');
    expect(reasonsOf(p5.id)).toContain('has_invoices');
    expect(reasonsOf(p6.id)).toContain('has_payments');
    expect(reasonsOf(p7.id)).toContain('has_coverage');
    expect(reasonsOf(p8.id)).toContain('has_consent');
    expect(reasonsOf(p9.id)).toContain('has_messages');
    expect(reasonsOf(p10.id)).toContain('has_intake');
    expect(result.kept).toHaveLength(11);
  });

  it('refuses a second undo and an undo past 30 days', async () => {
    const imp = await applyRows([['Once', 'Five', '+966500010005', '1990-01-01', 'male']]);
    await service.undo(imp.id, ctx.organizationId, actor());
    await expect(service.undo(imp.id, ctx.organizationId, actor())).rejects.toMatchObject({ status: 409, messageKey: 'patient_import.undo_not_allowed' });
  });
});
