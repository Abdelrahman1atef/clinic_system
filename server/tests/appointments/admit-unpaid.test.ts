import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg, msgWith } from '../setup/i18n';
import { createAppointment, seedCycleContext, type CycleContext } from '../cycle/fixtures';
import { settleAppointmentEvents } from '../../src/shared/appointment-events';

/**
 * 039 (MVP v1.35 §8 rule 22; owner decision 3 of 2026-10-23): *Let in without payment* — anyone at the desk who may update
 * appointments moves an Awaiting-payment patient to the waiting room, with a required reason kept on the appointment and in
 * the audit log.
 */
describe('appointments: let in without payment (§8 rule 22)', () => {
  let ctx: CycleContext;

  const admit = (token: string, id: string, body: Record<string, unknown>) =>
    request(app).post(`/api/v1/appointments/${id}/admit-unpaid`).set(bearer(token)).send(body);
  const awaiting = (o: Parameters<typeof createAppointment>[1] = {}) => createAppointment(ctx, { status: 'awaiting_payment', checkInTime: new Date(), ...o });

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
  });
  afterAll(disconnectDb);

  it('moves the patient to the waiting room and keeps the reason, recorded in the audit log', async () => {
    const apt = await awaiting();
    const res = await admit(ctx.receptionist.token, apt.id, { reason: '  Card machine down, pays tomorrow  ' });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe(msg('messages.appointment_admitted_unpaid'));
    expect(res.body.data).toMatchObject({ status: 'checked_in', unpaid_admission_reason: 'Card machine down, pays tomorrow' });
    // The arrival time stays: the wait counts from it.
    expect(new Date(res.body.data.check_in_time).getTime()).toBe(apt.check_in_time?.getTime());

    const entry = await waitForAudit({ entity_type: 'appointment', entity_id: apt.id, action: 'update' });
    expect(entry.user_id).toBe(ctx.receptionist.id);
    expect(entry.changes).toMatchObject({
      status: { before: 'awaiting_payment', after: 'checked_in' },
      unpaid_admission_reason: { before: null, after: 'Card machine down, pays tomorrow' },
    });
    await settleAppointmentEvents();
    const notices = await prisma.notification.findMany({ where: { organization_id: ctx.organizationId, event_key: { startsWith: `unpaid-admission:${apt.id}:` } } });
    expect(notices.map((n) => n.user_id).sort()).toEqual([ctx.userId, ctx.doctor.id].sort());
    expect(notices[0].params).toMatchObject({ reason: 'Card machine down, pays tomorrow' });
    expect(notices[0].action_url).toContain(`appointment=${apt.id}`);
    expect((await admit(ctx.receptionist.token, apt.id, { reason: 'Another reason' })).status).toBe(409);
    await settleAppointmentEvents();
    expect(await prisma.notification.count({ where: { event_key: { startsWith: `unpaid-admission:${apt.id}:` } } })).toBe(2);

    const visit = await request(app).post('/api/v1/encounters').set(bearer(ctx.doctor.token)).send({ appointment_id: apt.id });
    expect(visit.status).toBe(201);
    expect(visit.body.data.appointment.unpaid_admission_reason).toBe('Card machine down, pays tomorrow');
    const detail = await request(app).get(`/api/v1/encounters/${visit.body.data.id}`).set(bearer(ctx.doctor.token));
    expect(detail.body.data.appointment.unpaid_admission_reason).toBe('Card machine down, pays tomorrow');
    expect((await request(app).get(`/api/v1/encounters/${visit.body.data.id}`).set(bearer(ctx.otherDoctor.token))).status).toBe(404);
  });

  it.each([
    ['no reason', {}],
    ['a blank reason', { reason: '   ' }],
    ['a reason of 2 characters', { reason: 'ok' }],
    ['a reason over 300 characters', { reason: 'x'.repeat(301) }],
  ])('refuses %s (400) and changes nothing', async (_label, body) => {
    const apt = await awaiting();
    const res = await admit(ctx.receptionist.token, apt.id, body);
    expect(res.status).toBe(400);
    expect((res.body.error as { field: string }[])[0].field).toBe('reason');
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: apt.id } })).status).toBe('awaiting_payment');
  });

  it.each(['scheduled', 'confirmed', 'checked_in', 'in_progress', 'cancelled'] as const)('refuses an appointment that is %s (409)', async (status) => {
    const apt = await createAppointment(ctx, { status });
    const res = await admit(ctx.receptionist.token, apt.id, { reason: 'Known patient' });
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(msgWith('errors.invalid_transition', { from: status, to: 'checked_in' }));
  });

  it('follows the appointment scope: a doctor lets in their own patient, not another doctor\'s (404)', async () => {
    const own = await awaiting();
    expect((await admit(ctx.doctor.token, own.id, { reason: 'Regular patient' })).status).toBe(200);
    const other = await awaiting({ providerId: ctx.otherDoctor.id });
    expect((await admit(ctx.doctor.token, other.id, { reason: 'Regular patient' })).status).toBe(404);
  });

  it('needs Appointments Update: the accountant is refused (403)', async () => {
    const apt = await awaiting();
    expect((await admit(ctx.accountant.token, apt.id, { reason: 'Regular patient' })).status).toBe(403);
  });
});
