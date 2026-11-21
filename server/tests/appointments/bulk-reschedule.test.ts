import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider, nextDate } from '../setup/scheduling';
import { seedOrganization } from '../../src/modules/communication/communication.service';
import { startAudit, waitForAudit } from '../setup/audit';
import { isoDate } from '../../src/shared/time';
import { settleAppointmentEvents } from '../../src/shared/appointment-events';

interface Item { id: string; result: 'moved' | 'cancelled' | 'skipped'; refusal?: string; message?: 'sent' | 'not_sent' }
interface Answer { preview: boolean; items: Item[]; moved: number; cancelled: number; skipped: number; messages_sent: number; messages_not_sent: number }

/**
 * 046 (MVP v1.44 §8 rule 30, §21 Appointment 5 and 13; audit 2026-10-25 CLN-14; owner decision 2026-10-27): when a doctor
 * calls in sick the desk moves (to another doctor and / or day, same times) or cancels the doctor's day in one go — a
 * preview first, each appointment checked as a booking of its new slot and never forced, the ones that do not fit left
 * with their reason — and each patient is told; each doctor gets one notice for the run.
 */
describe('appointments: bulk reschedule of a doctor\'s day (§8 rule 30)', () => {
  let ctx: SeededContext;
  let reception: string;
  let receptionId: string;
  let drA: { id: string; token: string };
  let drB: { id: string; token: string };
  let seq = 0;
  const monday = nextDate(1, 3);
  const tuesday = nextDate(2, 3);
  const saturday = nextDate(6, 3);

  const bulk = (body: Record<string, unknown>, token = reception) => request(app).post('/api/v1/appointments/bulk-reschedule').set(bearer(token)).send(body);
  const row = (id: string) => prisma.appointment.findUniqueOrThrow({ where: { id } });

  const patient = async (over: Record<string, unknown> = {}) => {
    seq += 1;
    return prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: `P-BULK-${seq}`, first_name: 'Bulk', last_name: `Patient${seq}`, phone: `050123${String(4500 + seq)}`, preferred_language: 'en', ...over },
    });
  };
  const book = async (providerId: string, date: string, start: string, over: Record<string, unknown> = {}) => {
    const res = await request(app).post('/api/v1/appointments').set(bearer(reception)).send({ patient_id: (await patient(over)).id, provider_id: providerId, date, start_time: start, duration: 30 });
    expect(res.status).toBe(201);
    return res.body.data as { id: string; patient_id: string };
  };
  /** Drs A's Monday: 09:00, 09:30, 10:00. */
  const sickDay = async () => [await book(drA.id, monday, '09:00'), await book(drA.id, monday, '09:30'), await book(drA.id, monday, '10:00')];
  /** Every test starts with empty days: what a test booked or moved is cancelled. */
  const clearDay = () =>
    prisma.appointment.updateMany({
      where: { date: { in: [monday, tuesday].map((d) => new Date(`${d}T00:00:00.000Z`)) }, status: { not: 'cancelled' } },
      data: { status: 'cancelled', cancellation_reason: 'test reset' },
    });

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    await loginAs(app);
    await seedBranchCalendar(ctx);
    await seedOrganization(ctx.organizationId);
    await prisma.branch.update({ where: { id: ctx.branchId }, data: { phone: '+966112345678' } });
    ({ token: reception, userId: receptionId } = await createUserWithRoles(app, ctx, ['receptionist']));
    drA = await seedProvider(app, ctx);
    drB = await seedProvider(app, ctx);
  });
  afterEach(clearDay);
  afterAll(disconnectDb);

  it('previews a move to another doctor at the same times without writing anything', async () => {
    const day = await sickDay();
    const res = await bulk({ provider_id: drA.id, date: monday, appointment_ids: day.map((a) => a.id), action: 'move', target_provider_id: drB.id, preview: true });
    expect(res.status).toBe(200);
    const answer = res.body.data as Answer;
    expect(answer).toMatchObject({ preview: true, moved: 3, skipped: 0 });
    for (const a of day) expect((await row(a.id)).provider_id).toBe(drA.id);
  });

  it('moves each appointment in place to the other doctor, keeping its day and time', async () => {
    const day = await sickDay();
    const res = await bulk({ provider_id: drA.id, date: monday, appointment_ids: day.map((a) => a.id), action: 'move', target_provider_id: drB.id });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ preview: false, moved: 3, skipped: 0 });
    const after = await Promise.all(day.map((a) => row(a.id)));
    expect(after.map((a) => [a.provider_id, isoDate(a.date), a.start_time, a.status])).toEqual([
      [drB.id, monday, '09:00', 'scheduled'],
      [drB.id, monday, '09:30', 'scheduled'],
      [drB.id, monday, '10:00', 'scheduled'],
    ]);
  });

  it('skips an appointment whose new slot clashes, with the reason, and moves the others', async () => {
    const day = await sickDay();
    await book(drB.id, monday, '09:30');
    const res = await bulk({ provider_id: drA.id, date: monday, appointment_ids: day.map((a) => a.id), action: 'move', target_provider_id: drB.id });
    const answer = res.body.data as Answer;
    expect(answer).toMatchObject({ moved: 2, skipped: 1 });
    const clashed = answer.items.find((i) => i.id === day[1].id);
    expect(clashed).toMatchObject({ result: 'skipped' });
    expect(clashed?.refusal).toBeTruthy();
    expect((await row(day[1].id)).provider_id).toBe(drA.id);
  });

  it('moves to another day for the same doctor; a day the doctor does not work is refused per appointment', async () => {
    const day = await sickDay();
    const toTuesday = await bulk({ provider_id: drA.id, date: monday, appointment_ids: [day[0].id], action: 'move', target_date: tuesday });
    expect(toTuesday.body.data).toMatchObject({ moved: 1 });
    expect(isoDate((await row(day[0].id)).date)).toBe(tuesday);
    const toSaturday = await bulk({ provider_id: drA.id, date: monday, appointment_ids: [day[1].id], action: 'move', target_date: saturday });
    expect(toSaturday.body.data).toMatchObject({ moved: 0, skipped: 1 });
  });

  it('cancels the day with the reason and tells each patient with the given text', async () => {
    const day = await sickDay();
    const res = await bulk({
      provider_id: drA.id, date: monday, appointment_ids: day.map((a) => a.id), action: 'cancel', reason: 'Doctor unwell', notify: true,
      message: 'Your appointment was cancelled because the doctor is unwell. Please call us to book again.',
    });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ cancelled: 3, messages_sent: 3 });
    for (const a of day) {
      const r = await row(a.id);
      expect(r.status).toBe('cancelled');
      expect(r.cancellation_reason).toBe('Doctor unwell');
      const message = await prisma.message.findFirst({ where: { patient_id: a.patient_id }, orderBy: { created_at: 'desc' } });
      expect(message?.body).toContain('the doctor is unwell');
    }
  });

  it('tells moved patients their new time with the confirmation template; a patient without any contact is counted, the move stands', async () => {
    const reachable = await book(drA.id, monday, '09:00');
    const unreachable = await book(drA.id, monday, '09:30', { phone: '123', email: null, phone_secondary: null });
    const res = await bulk({ provider_id: drA.id, date: monday, appointment_ids: [reachable.id, unreachable.id], action: 'move', target_provider_id: drB.id, notify: true });
    const answer = res.body.data as Answer;
    expect(answer).toMatchObject({ moved: 2, messages_sent: 1, messages_not_sent: 1 });
    expect(answer.items.find((i) => i.id === unreachable.id)).toMatchObject({ result: 'moved', message: 'not_sent' });
    const message = await prisma.message.findFirst({ where: { patient_id: reachable.patient_id }, orderBy: { created_at: 'desc' } });
    expect(message?.template_type).toBe('appointment_confirmation');
  });

  it('gives each doctor one notice for the run, not one per appointment', async () => {
    const day = await sickDay();
    await settleAppointmentEvents();
    const before = { a: await prisma.notification.count({ where: { user_id: drA.id } }), b: await prisma.notification.count({ where: { user_id: drB.id } }) };
    expect((await bulk({ provider_id: drA.id, date: monday, appointment_ids: day.map((a) => a.id), action: 'move', target_provider_id: drB.id })).status).toBe(200);
    await settleAppointmentEvents();
    expect(await prisma.notification.count({ where: { user_id: drA.id } })).toBe(before.a + 1);
    expect(await prisma.notification.count({ where: { user_id: drB.id } })).toBe(before.b + 1);
  });

  it('skips appointments that are not the doctor\'s on that day, or not open', async () => {
    const day = await sickDay();
    const other = await book(drB.id, monday, '11:00');
    await prisma.appointment.update({ where: { id: day[2].id }, data: { status: 'checked_in', check_in_time: new Date() } });
    const res = await bulk({ provider_id: drA.id, date: monday, appointment_ids: [day[0].id, day[2].id, other.id], action: 'move', target_provider_id: drB.id });
    const answer = res.body.data as Answer;
    expect(answer).toMatchObject({ moved: 1, skipped: 2 });
    expect(answer.items.find((i) => i.id === other.id)).toMatchObject({ result: 'skipped', refusal: 'appointment.bulk_not_selectable' });
  });

  it('refuses a doctor with own scope (403) and a cancel without a reason (400)', async () => {
    const day = await sickDay();
    expect((await bulk({ provider_id: drA.id, date: monday, appointment_ids: [day[0].id], action: 'move', target_provider_id: drB.id }, drA.token)).status).toBe(403);
    expect((await bulk({ provider_id: drA.id, date: monday, appointment_ids: [day[0].id], action: 'cancel' })).status).toBe(400);
    expect((await bulk({ provider_id: drA.id, date: monday, appointment_ids: [day[0].id], action: 'move' })).status).toBe(400);
  });

  it('records each move in the audit trail as an appointment update', async () => {
    const day = await sickDay();
    await bulk({ provider_id: drA.id, date: monday, appointment_ids: [day[0].id], action: 'move', target_provider_id: drB.id });
    const entry = await waitForAudit({ entity_type: 'appointment', entity_id: day[0].id, action: 'update', user_id: receptionId });
    expect(entry.description).toBe('appointment.bulk_reschedule:1/1');
    expect(entry.changes).toMatchObject({ provider_id: { before: drA.id, after: drB.id } });
  });
});
