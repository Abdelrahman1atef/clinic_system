import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { createAppointment, seedCycleContext, type CycleContext } from '../cycle/fixtures';

/**
 * Owner 2026-10-23 (MVP v1.37 §8 rule 23): the desk's walk-in check-in never depends on the clock, the clinic's hours, a
 * holiday or the doctor's schedule — the patient is here. It books the clinic's current minute and checks in at once; the
 * payment gate (rule 22) still decides Checked-in or Awaiting payment.
 */
describe('appointments: walk-in check-in (§8 rule 23)', () => {
  let ctx: CycleContext;
  let patientId: string;
  let otherPatientId: string;
  let patientSequence = 0;

  const walkIn = (token: string, body: Record<string, unknown>) => request(app).post('/api/v1/appointments/walk-in').set(bearer(token)).send(body);
  const setFee = (fee: number) => prisma.organization.update({ where: { id: ctx.organizationId }, data: { default_new_consultation_fee: fee } });
  const createPatient = async () => {
    patientSequence += 1;
    const sequence = patientSequence;
    const patient = await prisma.patient.create({ data: {
      branch_id: ctx.branchId,
      patient_number: `P-WALKIN-${Date.now()}-${sequence}`,
      first_name: 'Walk-in', last_name: `Fixture ${sequence}`, phone: `+96650008${String(sequence).padStart(4, '0')}`,
    } });
    return patient.id;
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
  });
  afterAll(disconnectDb);
  beforeEach(async () => {
    await setFee(0);
    patientId = await createPatient();
    otherPatientId = await createPatient();
  });

  it('books the current minute and checks in, with the doctor\'s slot length — audited as a walk-in check-in', async () => {
    const res = await walkIn(ctx.receptionist.token, { patient_id: patientId, provider_id: ctx.doctor.id, chief_complaint: '  Toothache  ' });
    expect(res.status).toBe(201);
    expect(res.body.message).toBe(msg('messages.appointment_checked_in'));
    expect(res.body.data).toMatchObject({ status: 'checked_in', source: 'walk_in', type: 'new', chief_complaint: 'Toothache', warnings: [] });
    expect(res.body.data.check_in_time).toBeTruthy();
    const stored = await prisma.appointment.findUniqueOrThrow({ where: { id: res.body.data.id } });
    expect(stored.duration).toBeGreaterThan(0);

    const created = await waitForAudit({ entity_type: 'appointment', entity_id: stored.id, action: 'create' });
    expect(created.description).toBe(`appointment.walk_in_checkin:${stored.appointment_number}`);
    const checked = await waitForAudit({ entity_type: 'appointment', entity_id: stored.id, action: 'update' });
    expect(checked.changes).toMatchObject({ status: { before: 'scheduled', after: 'checked_in' } });
  });

  it('is never refused by the clinic\'s hours, a holiday today or the doctor\'s schedule', async () => {
    await prisma.workingHours.deleteMany({ where: { branch_id: ctx.branchId } });
    await prisma.providerSchedule.deleteMany({ where: { branch_id: ctx.branchId } });
    const today = new Date();
    await prisma.holiday.create({ data: { branch_id: ctx.branchId, name: 'Walk-in test closure', date: new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())), is_recurring: false } });
    const res = await walkIn(ctx.receptionist.token, { patient_id: patientId, provider_id: ctx.doctor.id });
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('checked_in');
  });

  it('a booking already in that time is a warning, never a refusal', async () => {
    const first = await walkIn(ctx.receptionist.token, { patient_id: patientId, provider_id: ctx.doctor.id });
    const second = await walkIn(ctx.receptionist.token, { patient_id: otherPatientId, provider_id: ctx.doctor.id });
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body.data.warnings).toEqual(['appointment.walk_in_overlap']);
  });

  it('waits at the desk when the clinic collects the consultation first (rule 22)', async () => {
    await setFee(150);
    const res = await walkIn(ctx.receptionist.token, { patient_id: patientId, provider_id: ctx.doctor.id });
    expect(res.status).toBe(201);
    expect(res.body.message).toBe(msg('messages.appointment_awaiting_payment'));
    expect(res.body.data.status).toBe('awaiting_payment');
  });

  it('refuses a provider that is not one (400) and an unknown patient (404), creating nothing', async () => {
    expect((await walkIn(ctx.receptionist.token, { patient_id: patientId, provider_id: ctx.accountant.id })).status).toBe(400);
    expect((await walkIn(ctx.receptionist.token, { patient_id: '00000000-0000-4000-8000-000000000000', provider_id: ctx.doctor.id })).status).toBe(404);
    expect(await prisma.appointment.count({ where: { patient_id: patientId } })).toBe(0);
  });

  it('a doctor checks in a walk-in for themselves only (400 on the provider for another doctor); the accountant is refused (403)', async () => {
    expect((await walkIn(ctx.doctor.token, { patient_id: patientId, provider_id: ctx.doctor.id })).status).toBe(201);
    const other = await walkIn(ctx.doctor.token, { patient_id: otherPatientId, provider_id: ctx.otherDoctor.id });
    expect(other.status).toBe(400);
    expect((other.body.error as { field: string }[])[0].field).toBe('provider_id');
    expect((await walkIn(ctx.accountant.token, { patient_id: otherPatientId, provider_id: ctx.doctor.id })).status).toBe(403);
  });

  // Owner 2026-10-23 (MVP v1.37 §8 rule 22): the doctor's walk-in visit skips the desk, so it is refused while payment is due.
  it('refuses a doctor\'s walk-in visit while the consultation is due; allows it when nothing is due or the clinic does not collect first', async () => {
    const visit = (patient_id: string) => request(app).post('/api/v1/encounters').set(bearer(ctx.doctor.token)).send({ patient_id });
    await setFee(150);
    const refused = await visit(patientId);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toBe(msg('encounter.walk_in_payment_required'));
    expect(await prisma.encounter.count({ where: { patient_id: patientId } })).toBe(0);

    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { checkin_payment_required: false } });
    expect((await visit(patientId)).status).toBe(201);
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { checkin_payment_required: true } });

    await setFee(0);
    expect((await visit(otherPatientId)).status).toBe(201);
  });

  it('keeps working next to an ordinary booking of the same patient', async () => {
    await createAppointment(ctx, { status: 'scheduled', patientId });
    expect((await walkIn(ctx.receptionist.token, { patient_id: patientId, provider_id: ctx.otherDoctor.id })).status).toBe(201);
  });
});
