import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { msg, msgWith } from '../setup/i18n';
import { isoDate, toMinutes } from '../../src/shared/time';
import { LAST_MINUTE_OF_DAY } from '../../src/modules/appointment/appointment.constants';
import { createAppointment, dayFromToday, seedCycleContext, today, type CycleContext } from '../cycle/fixtures';

/**
 * 046 (MVP v1.44 §8 rule 28; audit 2026-10-25 CLN-03 / W-05; owner decision 2026-10-27): a patient who arrives on another day
 * than booked is checked in only after the desk confirms a warning; the appointment then moves to today — today's ticket,
 * the current time, the old date kept in `early_from_date` — and is paid before the visit whatever the clinic's
 * payment-first setting: *Let in without payment* is refused, and the visit cannot start until it is paid.
 */
describe('appointments: check-in on another day (§8 rule 28)', () => {
  let ctx: CycleContext;
  let seq = 0;

  const post = (token: string, url: string, body: Record<string, unknown> = {}) => request(app).post(`/api/v1/${url}`).set(bearer(token)).send(body);
  const checkIn = (id: string, body: Record<string, unknown> = {}) => post(ctx.receptionist.token, `appointments/${id}/check-in`, body);
  const row = (id: string) => prisma.appointment.findUniqueOrThrow({ where: { id } });
  /** A date column as answered ("2026-10-29T00:00:00.000Z") → its day. */
  const day = (value: unknown) => String(value).slice(0, 10);
  const setPaymentFirst = (checkin_payment_required: boolean) => prisma.organization.update({ where: { id: ctx.organizationId }, data: { checkin_payment_required } });

  const newPatient = async () => {
    seq += 1;
    return prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-EARLY-${seq}`, first_name: 'Early', last_name: `Arrival${seq}`, phone: `+9665000091${String(seq).padStart(2, '0')}` },
    });
  };
  const booked = async (o: Parameters<typeof createAppointment>[1] = {}) => createAppointment(ctx, { patientId: (await newPatient()).id, date: dayFromToday(2), startTime: '10:00', ...o });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
    // The fixture doctor charges 200 for a new consultation; the other doctor charges nothing (clinic defaults 0).
    await prisma.user.update({ where: { id: ctx.doctor.id }, data: { new_consultation_fee: 200, follow_up_fee: 0 } });
  });
  afterAll(disconnectDb);

  it('refuses a check-in on another day without the desk confirming the warning (409 appointment.not_today), changing nothing', async () => {
    const apt = await booked();
    const res = await checkIn(apt.id);
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(msgWith('appointment.not_today', { date: dayFromToday(2) }));
    const after = await row(apt.id);
    expect(after.status).toBe('scheduled');
    expect(isoDate(after.date)).toBe(dayFromToday(2));
    expect(after.check_in_time).toBeNull();
  });

  it('confirmed, moves the appointment to today at the current time with today\'s ticket, and waits for payment', async () => {
    const before = await prisma.appointment.count({ where: { branch_id: ctx.branchId, date: new Date(`${today()}T00:00:00.000Z`), ticket_number: { not: null } } });
    const apt = await booked({ duration: 45 });
    const res = await checkIn(apt.id, { early: true });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'awaiting_payment', room_id: null });
    expect(day(res.body.data.date)).toBe(today());
    expect(day(res.body.data.early_from_date)).toBe(dayFromToday(2));
    const after = await row(apt.id);
    expect(isoDate(after.date)).toBe(today());
    expect(after.early_from_date && isoDate(after.early_from_date)).toBe(dayFromToday(2));
    expect(after.start_time).not.toBe('10:00');
    // 046 `todaysSlot`: today's slot starts at the current minute and keeps its duration, clipped to the end of the day — so a check-in
    // in the clinic's last 45 minutes gets what is left of the day (the rule, asserted from the stored start, not from the wall clock).
    const startMinutes = Math.min(toMinutes(after.start_time), LAST_MINUTE_OF_DAY - 1);
    expect(after.duration).toBe(Math.min(45, LAST_MINUTE_OF_DAY - startMinutes));
    expect(after.check_in_time).not.toBeNull();
    expect(after.ticket_number).toBe(before + 1);
  });

  it('a patient booked for a past day is moved to today the same way', async () => {
    const apt = await booked({ date: dayFromToday(-1) });
    const res = await checkIn(apt.id, { early: true });
    expect(res.status).toBe(200);
    expect(day(res.body.data.date)).toBe(today());
    expect(day(res.body.data.early_from_date)).toBe(dayFromToday(-1));
  });

  it('refuses to let an early arrival in without payment (409 appointment.early_payment_required)', async () => {
    const apt = await booked();
    expect((await checkIn(apt.id, { early: true })).body.data.status).toBe('awaiting_payment');
    const res = await post(ctx.receptionist.token, `appointments/${apt.id}/admit-unpaid`, { reason: 'Will pay later' });
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(msg('appointment.early_payment_required'));
    expect((await row(apt.id)).status).toBe('awaiting_payment');
  });

  it('the doctor cannot start the visit until it is paid; paid in full, the patient goes to the waiting room', async () => {
    const apt = await booked();
    await checkIn(apt.id, { early: true });
    const start = await post(ctx.doctor.token, 'encounters', { appointment_id: apt.id });
    expect(start.status).toBe(409);
    const created = await post(ctx.receptionist.token, `appointments/${apt.id}/invoice`);
    expect(created.status).toBe(201);
    const issued = await post(ctx.receptionist.token, `invoices/${created.body.data.invoice.id}/issue`);
    expect(issued.status).toBe(200);
    const paid = await post(ctx.receptionist.token, `invoices/${issued.body.data.id}/payments`, { amount: issued.body.data.patient_balance, payment_method: 'cash' });
    expect(paid.status).toBe(201);
    expect((await row(apt.id)).status).toBe('checked_in');
  });

  it('needs payment even when the clinic does not require payment before the waiting room', async () => {
    await setPaymentFirst(false);
    try {
      const apt = await booked();
      expect((await checkIn(apt.id, { early: true })).body.data.status).toBe('awaiting_payment');
      // A same-day check-in in such a clinic still goes straight to the waiting room.
      const sameDay = await booked({ date: today(), startTime: '23:00' });
      expect((await checkIn(sameDay.id)).body.data.status).toBe('checked_in');
    } finally {
      await setPaymentFirst(true);
    }
  });

  it('with nothing to pay (a doctor without a fee), checks the early arrival in directly', async () => {
    const apt = await booked({ providerId: ctx.otherDoctor.id });
    const res = await checkIn(apt.id, { early: true });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('checked_in');
    expect(day(res.body.data.date)).toBe(today());
  });

  it('a clash with the doctor\'s bookings today is only a warning (appointment.early_overlap)', async () => {
    await createAppointment(ctx, { patientId: (await newPatient()).id, providerId: ctx.otherDoctor.id, date: today(), startTime: '00:00', duration: 1439 });
    const apt = await booked({ providerId: ctx.otherDoctor.id });
    const res = await checkIn(apt.id, { early: true });
    expect(res.status).toBe(200);
    expect(res.body.data.warnings).toContain('appointment.early_overlap');
  });

  it('tells the doctor that the appointment moved to today', async () => {
    const apt = await booked();
    await checkIn(apt.id, { early: true });
    const notice = await prisma.notification.findFirst({ where: { user_id: ctx.doctor.id, type: 'appointment', action_url: { contains: today() } }, orderBy: { created_at: 'desc' } });
    expect(notice).not.toBeNull();
  });

  it('a same-day check-in needs no confirmation and keeps its booked time', async () => {
    const apt = await booked({ date: today(), startTime: '23:30', providerId: ctx.otherDoctor.id });
    const res = await checkIn(apt.id);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'checked_in', start_time: '23:30', early_from_date: null });
  });
});
