import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { expectNoAudit, startAudit, waitForAudit } from '../setup/audit';
import { FULL_INTAKE, createAppointment, getAppointmentIntake, putAppointmentIntake, seedIntakeContext, type IntakeContext } from './fixtures';

/** 020 research R6 (FR-005, FR-020): the intake service records its own audit entries; the middleware skips the route. */
describe('visit intake audit trail', () => {
  let ctx: IntakeContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedIntakeContext(app);
    await startAudit();
  });
  afterAll(disconnectDb);

  it('records the first save as "create visit_intake" with the values', async () => {
    const appointment = await createAppointment(ctx);
    const res = await putAppointmentIntake(app, ctx.receptionistToken, appointment.id, FULL_INTAKE);
    expect(res.status).toBe(201);

    const entry = await waitForAudit({ action: 'create', entity_type: 'visit_intake', entity_id: res.body.data.id });
    expect(entry.user_id).toBe(ctx.receptionistId);
    expect(entry.organization_id).toBe(ctx.organizationId);
    expect(entry.branch_id).toBe(ctx.branchId);
    expect(entry.changes).toEqual({
      systolic: { before: null, after: 120 },
      diastolic: { before: null, after: 80 },
      pulse: { before: null, after: 72 },
      respiratory_rate: { before: null, after: 16 },
      temperature: { before: null, after: 36.8 },
      oxygen_saturation: { before: null, after: 98 },
      blood_glucose: { before: null, after: 110 },
      glucose_timing: { before: null, after: 'fasting' },
      weight: { before: null, after: 74.5 },
      height: { before: null, after: 172 },
      notes: { before: null, after: 'Calm, no complaints' },
    });
  });

  it('records a changed save as "update visit_intake" with the before and after of the changed fields only', async () => {
    const appointment = await createAppointment(ctx);
    const first = await putAppointmentIntake(app, ctx.receptionistToken, appointment.id, FULL_INTAKE);
    const second = await putAppointmentIntake(app, ctx.doctorToken, appointment.id, { ...FULL_INTAKE, temperature: 37.4, weight: 75, notes: null });
    expect(second.status).toBe(200);

    const entry = await waitForAudit({ action: 'update', entity_type: 'visit_intake', entity_id: first.body.data.id });
    expect(entry.user_id).toBe(ctx.doctorId);
    expect(entry.changes).toEqual({
      temperature: { before: 36.8, after: 37.4 },
      weight: { before: 74.5, after: 75 },
      notes: { before: 'Calm, no complaints', after: null },
    });
  });

  it('records nothing for a save that changes nothing', async () => {
    const appointment = await createAppointment(ctx);
    const first = await putAppointmentIntake(app, ctx.receptionistToken, appointment.id, FULL_INTAKE);
    await waitForAudit({ action: 'create', entity_type: 'visit_intake', entity_id: first.body.data.id });

    const again = await putAppointmentIntake(app, ctx.doctorToken, appointment.id, FULL_INTAKE);
    expect(again.status).toBe(200);
    // Nothing changed, so nobody "updated" it.
    expect(again.body.data.updated_by).toBeNull();
    expect(await expectNoAudit({ action: 'update', entity_type: 'visit_intake', entity_id: first.body.data.id })).toBe(0);
  });

  it('records a read through the appointment only when an intake is returned', async () => {
    const empty = await createAppointment(ctx);
    const none = await getAppointmentIntake(app, ctx.receptionistToken, empty.id);
    expect(none.body.data).toBeNull();

    const appointment = await createAppointment(ctx);
    const saved = await putAppointmentIntake(app, ctx.receptionistToken, appointment.id, { pulse: 70 });
    const read = await getAppointmentIntake(app, ctx.doctorToken, appointment.id);
    expect(read.status).toBe(200);

    const entry = await waitForAudit({ action: 'read', entity_type: 'visit_intake', entity_id: saved.body.data.id });
    expect(entry.user_id).toBe(ctx.doctorId);
    expect(entry.changes).toBeNull();
    // The read that returned nothing left no entry: the only read entries are of the saved intake.
    expect(await expectNoAudit({ action: 'read', entity_type: 'visit_intake', entity_id: { not: saved.body.data.id } })).toBe(0);
  });

  it('never writes an appointment entry for an intake save or read', async () => {
    const appointment = await createAppointment(ctx);
    await putAppointmentIntake(app, ctx.receptionistToken, appointment.id, { pulse: 70 });
    const second = await putAppointmentIntake(app, ctx.receptionistToken, appointment.id, { pulse: 71 });
    await getAppointmentIntake(app, ctx.receptionistToken, appointment.id);
    await waitForAudit({ action: 'update', entity_type: 'visit_intake', entity_id: second.body.data.id });
    expect(await expectNoAudit({ entity_type: 'appointment' })).toBe(0);
    expect(await prisma.auditLog.count({ where: { entity_id: appointment.id } })).toBe(0);
  });
});
