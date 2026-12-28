import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, inOrg, type SeededContext } from '../setup/auth';
import { createClinic } from '../setup/identity';
import { field, msgWith } from '../setup/i18n';
import * as realPatientService from '../../src/modules/patient/patient.service';
import * as realImportService from '../../src/modules/patient-import/patient-import.service';
import { closePatientImportJobs } from '../../src/modules/patient-import/patient-import.queue';
import { addDays, dateInZone } from '../../src/shared/time';

/** 00:30 on 28 October in Riyadh (UTC+3) — still 27 October in UTC, and 17:30 on 27 October in New York. */
const NIGHT = new Date('2026-10-27T21:30:00.000Z');
const TODAY = '2026-10-28';
const TOMORROW = '2026-10-29';
const utcMidnight = (day: string) => new Date(`${day}T00:00:00.000Z`);
const futureDate = { status: 400, details: [{ field: 'date_of_birth', key: 'validation.future_date' }] };

/**
 * 048 (MVP v1.46 §7 `date_of_birth` row and rule 15, §21 Patient 6): a date of birth is never after the clinic's today,
 * worked out in the organisation's own time zone. The old check compared the date (UTC midnight) with the server's
 * clock, so a newborn registered at 00:30 in Riyadh was refused until 03:00.
 */
describe("a date of birth against the clinic's own day (048)", () => {
  let ctx: SeededContext;
  let token: string;
  let other: Awaited<ReturnType<typeof createClinic>>;
  // 028: the suite runs as clinic_app — services called outside a request run as their organisation.
  const patientService = inOrg(() => ctx.organizationId, realPatientService);
  const otherPatientService = inOrg(() => other.organizationId, realPatientService);
  const importService = inOrg(() => ctx.organizationId, realImportService);

  // A newborn is a minor: the emergency contact is required (§21 Patient 5).
  const newborn = (date_of_birth: Date, extra: Record<string, unknown> = {}) => ({
    branch_id: ctx.branchId, first_name: 'Night', last_name: 'Baby', phone: '+966500048001', gender: 'female', date_of_birth,
    emergency_contact_name: 'Mona Baby', emergency_contact_phone: '+966500048002', ...extra,
  });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { timezone: 'Asia/Riyadh' } });
    other = await createClinic('Evening Clinic');
    await prisma.organization.update({ where: { id: other.organizationId }, data: { timezone: 'America/New_York' } });
    token = await loginAs(app);
  });
  afterAll(async () => {
    await closePatientImportJobs();
    await disconnectDb();
  });

  it("registers a patient born today at 00:30 in Riyadh, and refuses tomorrow's date", async () => {
    const created = await patientService.createPatient(newborn(utcMidnight(TODAY)), ctx.userId, ctx.organizationId, NIGHT);
    expect(created.date_of_birth?.toISOString().slice(0, 10)).toBe(TODAY);
    await expect(patientService.createPatient(newborn(utcMidnight(TOMORROW), { phone: '+966500048003' }), ctx.userId, ctx.organizationId, NIGHT)).rejects.toMatchObject(futureDate);
  });

  it("changes a date of birth to today at 00:30 in Riyadh, and refuses tomorrow's date", async () => {
    const patient = await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-NIGHT-2', first_name: 'Late', last_name: 'Entry', phone: '+966500048004', gender: 'male', date_of_birth: new Date('1990-01-01') },
    });
    const contact = { emergency_contact_name: 'Hala Entry', emergency_contact_phone: '+966500048005' };
    const updated = await patientService.updatePatient(patient.id, { date_of_birth: utcMidnight(TODAY), ...contact, expected_updated_at: patient.updated_at.toISOString() }, ctx.organizationId, NIGHT);
    expect(updated.date_of_birth?.toISOString().slice(0, 10)).toBe(TODAY);
    await expect(patientService.updatePatient(patient.id, { date_of_birth: utcMidnight(TOMORROW), ...contact, expected_updated_at: updated.updated_at.toISOString() }, ctx.organizationId, NIGHT)).rejects.toMatchObject(futureDate);
    const stored = await prisma.patient.findUniqueOrThrow({ where: { id: patient.id } });
    expect(stored.date_of_birth?.toISOString().slice(0, 10)).toBe(TODAY);
  });

  it("uses the patient's own organisation's time zone — 28 October is still tomorrow in New York", async () => {
    await expect(
      otherPatientService.createPatient(newborn(utcMidnight(TODAY), { branch_id: other.branchId, phone: '+966500048006' }), ctx.userId, other.organizationId, NIGHT)
    ).rejects.toMatchObject(futureDate);
  });

  it('keeps no lower limit (D3)', async () => {
    const old = await patientService.createPatient(newborn(utcMidnight('1890-01-01'), { phone: '+966500048007' }), ctx.userId, ctx.organizationId, NIGHT);
    expect(old.date_of_birth?.toISOString().slice(0, 10)).toBe('1890-01-01');
  });

  it("answers 400 validation.future_date on the field for the clinic's tomorrow through the API", async () => {
    const tomorrow = addDays(dateInZone(new Date(), 'Asia/Riyadh'), 1);
    const res = await request(app).post('/api/v1/patients').set(bearer(token)).send({
      branch_id: ctx.branchId, first_name: 'Api', last_name: 'Tomorrow', phone: '+966500048008', gender: 'male', date_of_birth: tomorrow,
    });
    expect(res.status).toBe(400);
    expect((res.body.error as { field: string; message: string }[])[0]).toMatchObject({
      field: 'date_of_birth',
      message: msgWith('validation.future_date', { field: field('date_of_birth') }),
    });
    expect(await prisma.patient.count({ where: { last_name: 'Tomorrow' } })).toBe(0);
  });

  it("reads an import's date of birth and registration date against the clinic's today, once per preview", async () => {
    const header = ['First Name', 'Last Name', 'Phone', 'Date of Birth', 'Gender', 'Registration Date'];
    const rows = [
      ['Today', 'Born', '+966500048011', TODAY, 'female', TODAY],
      ['Tomorrow', 'Born', '+966500048012', TOMORROW, 'female', ''],
      ['Tomorrow', 'Registered', '+966500048013', '1990-04-02', 'male', TOMORROW],
    ];
    const preview = await importService.previewImport({ branch_id: ctx.branchId, file_name: 'night.csv', header, rows }, { id: ctx.userId, organization_id: ctx.organizationId }, NIGHT);
    expect(preview).toMatchObject({ ready_count: 1, refused_count: 2 });
    const refused = await importService.rowsOf(preview.id, ctx.organizationId, 'refused', 0, 10);
    const reasons = (refused.items as { n: number; reasons: { key: string; params?: { field?: string } }[] }[]).map((r) => [r.n, r.reasons.map((f) => `${f.params?.field}:${f.key}`)]);
    expect(reasons).toEqual([
      [3, ['date_of_birth:validation.future_date']],
      [4, ['registration_date:validation.future_date']],
    ]);
  });
});
