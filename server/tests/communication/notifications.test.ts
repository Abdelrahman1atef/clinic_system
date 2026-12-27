import request from 'supertest';
import { UnrecoverableError } from 'bullmq';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { putFresh } from '../setup/fresh-put';
import { seedOrgBranchAdmin, createUserWithRoles, bearer, type SeededContext, inOrg } from '../setup/auth';
import { seedBranchCalendar, seedProvider, nextDate } from '../setup/scheduling';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { addDays } from '../../src/shared/time';
import { formatDate, formatTime } from '../../src/shared/message-placeholders';
import { arabicIndicDigits } from '../../src/shared/arabic';
import { settleAppointmentEvents } from '../../src/shared/appointment-events';
import { emitMessageFailure } from '../../src/shared/message-events';
import { failNext, resetChannels } from '../../src/shared/channels';
import { processMessage } from '../../src/modules/message/message.queue';
import { runCleanup, runTick } from '../../src/modules/communication/communication.triggers';
import * as realNotificationService from '../../src/modules/notification/notification.service';
import { countKey } from '../../src/modules/notification/notification.constants';
import { noticesFor } from '../../src/modules/notification/notification.listeners';

/**
 * 023 US7 T034 (MVP v1.18 §13 rule 23, FR-029–FR-033, research R6/R11, SC-007): the stored notifications of the bell —
 * an appointment booked, rescheduled, cancelled or moved by someone else → its provider (nobody when the provider acts);
 * a manual message that finally failed → its sender; once a day at the send window's start, yesterday's failed
 * automatic messages → the Message Templates Write holders (one per user and day); listed unread first with the unread
 * count, written in the request's language; marked read one by one or all at once (someone else's: 404); the unread
 * count cached a minute and cleared on every change; read ones deleted after 90 days; reads audited; self-service.
 */

const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+03:00`);

type Item = { id: string; type: string; title: string; body: string; action_url: string | null; is_read: boolean; read_at: string | null; created_at: string };

describe('staff notifications', () => {
  let ctx: SeededContext;
  // 028: the suite runs as clinic_app - this module is called outside a request, so it runs as the seeded organisation.
  const notificationService = inOrg(() => ctx.organizationId, realNotificationService);
  let patientId: string;
  let receptionist: { userId: string; token: string };
  let admin: { userId: string; token: string };
  let accountant: { userId: string; token: string };
  let drA: { id: string; token: string };
  let drB: { id: string; token: string };

  // Free 30-minute slots of the providers' Sun–Thu 09:00–12:00 schedule, one per booking.
  const sunday = nextDate(0, 3);
  const days = [0, 1, 2, 3, 4].map((i) => addDays(sunday, i));
  const times = ['09:00', '09:30', '10:00', '10:30', '11:00', '11:30'];
  let slotIndex = 0;
  const nextSlot = () => {
    const slot = { date: days[Math.floor(slotIndex / times.length)], start_time: times[slotIndex % times.length] };
    slotIndex += 1;
    return slot;
  };

  const notificationsOf = (user_id: string) => prisma.notification.findMany({ where: { user_id }, orderBy: [{ created_at: 'asc' }, { id: 'asc' }] });
  const list = (token: string, query = '', lang?: 'ar') => {
    const req = request(app).get(`/api/v1/notifications${query}`).set(bearer(token));
    return lang ? req.set('Accept-Language', lang) : req;
  };
  const readOne = (token: string, id: string) => request(app).put(`/api/v1/notifications/${id}/read`).set(bearer(token));
  const readAll = (token: string) => request(app).put('/api/v1/notifications/read-all').set(bearer(token));

  /** Books through the API and waits for the notification written after the response. */
  const book = async (token: string, body: Record<string, unknown> = {}) => {
    const slot = nextSlot();
    const res = await request(app).post('/api/v1/appointments').set(bearer(token)).send({ patient_id: patientId, provider_id: drA.id, ...slot, ...body });
    expect(res.status).toBe(201);
    await settleAppointmentEvents();
    return res.body.data as { id: string; date: string; start_time: string; provider_id: string };
  };

  const input = (over: Partial<realNotificationService.NotificationInput> = {}): realNotificationService.NotificationInput => ({
    organization_id: ctx.organizationId,
    type: 'appointment',
    title_key: 'notification.appointment_created.title',
    body_key: 'notification.appointment_created.body',
    params: { user: { name: 'Rana Desk', name_ar: 'رنا مكتب' }, patient: { name: 'Sara Ali', name_ar: 'سارة علي' }, date: days[0], time: '09:30' },
    action_url: '/appointments',
    ...over,
  });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    await startAudit();
    const seeded = await seedBranchCalendar(ctx);
    patientId = seeded.patient.id;
    await prisma.patient.update({ where: { id: patientId }, data: { first_name_ar: 'سارة', last_name_ar: 'علي' } });
    receptionist = await createUserWithRoles(app, ctx, ['receptionist']);
    await prisma.user.update({ where: { id: receptionist.userId }, data: { first_name: 'Rana', last_name: 'Desk', first_name_ar: 'رنا', last_name_ar: 'مكتب' } });
    admin = await createUserWithRoles(app, ctx, ['admin']);
    accountant = await createUserWithRoles(app, ctx, ['accountant']);
    drA = await seedProvider(app, ctx);
    drB = await seedProvider(app, ctx);
  });
  beforeEach(async () => {
    await settleAppointmentEvents();
    await prisma.notification.deleteMany({});
    const keys = await redis.keys('notif:count:*');
    if (keys.length) await redis.del(...keys);
  });
  afterAll(disconnectDb);

  describe('appointments changed by someone else (rule 23 (a))', () => {
    it('tells the provider of a booking by the front desk — once, linked to the appointment on its day, in EN and AR', async () => {
      const appointment = await book(receptionist.token);
      const rows = await notificationsOf(drA.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        organization_id: ctx.organizationId, type: 'appointment', is_read: false, read_at: null, event_key: null,
        title_key: 'notification.appointment_created.title', body_key: 'notification.appointment_created.body',
        action_url: `/appointments?date=${appointment.date.slice(0, 10)}&appointment=${appointment.id}`,
      });
      const day = appointment.date.slice(0, 10);
      expect(rows[0].params).toEqual({ user: { name: 'Rana Desk', name_ar: 'رنا مكتب' }, patient: { name: 'Sara Ali', name_ar: 'سارة علي' }, date: day, time: appointment.start_time });

      const en = await list(drA.token);
      expect(en.status).toBe(200);
      expect(en.body.data).toMatchObject({ total: 1, skip: 0, take: 25, unread_count: 1 });
      expect(en.body.data.items).toEqual([
        {
          id: rows[0].id, type: 'appointment', title: 'New appointment', audible: true,
          body: `Rana Desk booked Sara Ali with you on ${formatDate(day, 'en')} at ${formatTime(appointment.start_time, 'en')}`,
          action_url: `/appointments?date=${day}&appointment=${appointment.id}`, is_read: false, read_at: null, created_at: rows[0].created_at.toISOString(),
        },
      ]);
      const ar = await list(drA.token, '', 'ar');
      expect(ar.body.data.items[0]).toMatchObject({
        title: 'موعد جديد',
        body: `حجز رنا مكتب موعدًا معك للمريض سارة علي يوم ${arabicIndicDigits(formatDate(day, 'ar'))} الساعة ${arabicIndicDigits(formatTime(appointment.start_time, 'ar'))}`,
      });

      // Nobody else hears of it.
      for (const user of [ctx.userId, receptionist.userId, drB.id]) expect(await notificationsOf(user)).toHaveLength(0);
    });

    it('tells nobody when the provider books or moves their own appointment', async () => {
      const own = await book(drA.token);
      const slot = nextSlot();
      const moved = await request(app).post(`/api/v1/appointments/${own.id}/reschedule`).set(bearer(drA.token)).send(slot);
      expect(moved.status).toBe(201);
      await settleAppointmentEvents();
      expect(await prisma.notification.count()).toBe(0);
    });

    it('tells the provider of a reschedule, a cancel and a new time — linked to the appointment as it now stands', async () => {
      const first = await book(receptionist.token);
      const slot = nextSlot();
      const moved = await request(app).post(`/api/v1/appointments/${first.id}/reschedule`).set(bearer(receptionist.token)).send(slot);
      expect(moved.status).toBe(201);
      await settleAppointmentEvents();
      const newId = moved.body.data.id as string;

      const later = nextSlot();
      const changed = await request(app).put(`/api/v1/appointments/${newId}`).set(bearer(receptionist.token)).send(later);
      expect(changed.status).toBe(200);
      await settleAppointmentEvents();
      // A change of the notes only is no change of the appointment's time.
      expect((await putFresh(app, `/api/v1/appointments/${newId}`, receptionist.token, { notes: 'Bring X-rays' })).status).toBe(200);
      await settleAppointmentEvents();

      const cancelled = await request(app).delete(`/api/v1/appointments/${newId}`).set(bearer(receptionist.token)).send({ cancellation_reason: 'Patient request' });
      expect(cancelled.status).toBe(200);
      await settleAppointmentEvents();

      const rows = await notificationsOf(drA.id);
      expect(rows.map((r) => r.title_key)).toEqual([
        'notification.appointment_created.title',
        'notification.appointment_rescheduled.title',
        'notification.appointment_updated.title',
        'notification.appointment_cancelled.title',
      ]);
      expect(rows[1]).toMatchObject({ action_url: `/appointments?date=${slot.date}&appointment=${newId}` });
      expect(rows[1].params).toMatchObject({ date: slot.date, time: slot.start_time });
      expect(rows[2]).toMatchObject({ action_url: `/appointments?date=${later.date}&appointment=${newId}` });
      expect(rows[2].params).toMatchObject({ date: later.date, time: later.start_time });
      expect(rows[3]).toMatchObject({ action_url: `/appointments?date=${later.date}&appointment=${newId}` });

      const items = (await list(drA.token)).body.data.items as Item[];
      expect(items.map((i) => i.title)).toEqual(['Appointment cancelled', 'Appointment changed', 'Appointment rescheduled', 'New appointment']);
      expect(items[2].body).toBe(`Rana Desk moved Sara Ali's appointment with you to ${formatDate(slot.date, 'en')} at ${formatTime(slot.start_time, 'en')}`);
      expect(items[1].body).toBe(`Rana Desk changed Sara Ali's appointment with you to ${formatDate(later.date, 'en')} at ${formatTime(later.start_time, 'en')}`);
      expect(items[0].body).toBe(`Rana Desk cancelled Sara Ali's appointment with you on ${formatDate(later.date, 'en')} at ${formatTime(later.start_time, 'en')}`);
    });

    it('moving an appointment to another provider is a new appointment for them and a cancelled one for the first', async () => {
      const original = await book(receptionist.token);
      const slot = nextSlot();
      const moved = await request(app).post(`/api/v1/appointments/${original.id}/reschedule`).set(bearer(receptionist.token)).send({ ...slot, provider_id: drB.id });
      expect(moved.status).toBe(201);
      await settleAppointmentEvents();

      const toB = await notificationsOf(drB.id);
      expect(toB).toHaveLength(1);
      expect(toB[0]).toMatchObject({ title_key: 'notification.appointment_created.title', action_url: `/appointments?date=${slot.date}&appointment=${moved.body.data.id}` });
      const toA = await notificationsOf(drA.id);
      expect(toA.map((r) => r.title_key)).toEqual(['notification.appointment_created.title', 'notification.appointment_cancelled.title']);
      const originalDay = original.date.slice(0, 10);
      expect(toA[1]).toMatchObject({ action_url: `/appointments?date=${originalDay}&appointment=${original.id}` });
      expect(toA[1].params).toMatchObject({ date: originalDay, time: original.start_time });

      // A PUT that changes the provider: the appointment is no longer the first provider's to open — linked to the day.
      const putSlot = nextSlot();
      const second = await book(receptionist.token, { ...putSlot, provider_id: drB.id });
      const put = await putFresh(app, `/api/v1/appointments/${second.id}`, receptionist.token, { provider_id: drA.id });
      expect(put.status).toBe(200);
      await settleAppointmentEvents();
      const last = <T>(rows: T[]) => rows[rows.length - 1];
      expect(last(await notificationsOf(drB.id))).toMatchObject({ title_key: 'notification.appointment_cancelled.title', action_url: `/appointments?date=${putSlot.date}` });
      expect(last(await notificationsOf(drA.id))).toMatchObject({
        title_key: 'notification.appointment_created.title', action_url: `/appointments?date=${putSlot.date}&appointment=${second.id}`,
      });
    });

    it('works out who hears of an event without the actor (pure rule)', () => {
      const base = { id: 'a2', organization_id: 'o', branch_id: 'b', patient_id: 'p', provider_id: 'drB', date: '2031-01-05', start_time: '10:00', status: 'scheduled' };
      expect(noticesFor({ ...base, kind: 'created', actor_id: 'drB' })).toEqual([]);
      expect(noticesFor({ ...base, kind: 'rescheduled', actor_id: 'drB', previous: { id: 'a1', date: '2031-01-04', start_time: '09:00', provider_id: 'drA' } })).toEqual([
        { user_id: 'drA', kind: 'cancelled', date: '2031-01-04', time: '09:00', action_url: '/appointments?date=2031-01-04&appointment=a1' },
      ]);
      expect(noticesFor({ ...base, kind: 'updated', actor_id: 'desk', previous: { id: 'a2', date: '2031-01-05', start_time: '09:00', provider_id: 'drB' } })).toEqual([
        { user_id: 'drB', kind: 'updated', date: '2031-01-05', time: '10:00', action_url: '/appointments?date=2031-01-05&appointment=a2' },
      ]);
    });
  });

  describe('a manual message that finally failed (rule 23 (b))', () => {
    beforeEach(async () => {
      resetChannels();
      const keys = await redis.keys('rl:msg:*');
      if (keys.length) await redis.del(...keys);
    });

    it('tells its sender once, as an alert linked to the patient’s Messages tab', async () => {
      const sent = await request(app).post('/api/v1/messages/send').set(bearer(receptionist.token)).send({ patient_id: patientId, channel: 'whatsapp', body: 'Hello' });
      expect(sent.status).toBe(201);
      failNext('whatsapp', 'permanent', 'WhatsApp 131026: Message undeliverable');
      await expect(processMessage(sent.body.data.id)).rejects.toBeInstanceOf(UnrecoverableError);

      const rows = await notificationsOf(receptionist.userId);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        type: 'alert', title_key: 'notification.message_failed.title', body_key: 'notification.message_failed.body',
        action_url: `/patients/${patientId}?tab=messages`, event_key: `message-failed:${sent.body.data.id}`,
      });
      expect(rows[0].params).toEqual({ patient: { name: 'Sara Ali', name_ar: 'سارة علي' }, channel: 'whatsapp' });
      expect((await list(receptionist.token)).body.data.items[0]).toMatchObject({ title: 'Message not sent', body: 'Your message to Sara Ali by WhatsApp could not be sent' });
      expect((await list(receptionist.token, '', 'ar')).body.data.items[0]).toMatchObject({ title: 'تعذّر إرسال رسالة', body: 'تعذّر إرسال رسالتك إلى سارة علي عبر واتساب' });

      // The same failure reported again changes nothing (one per message).
      await emitMessageFailure({
        message_id: sent.body.data.id, organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: patientId,
        patient: { id: patientId, name: 'Sara Ali', name_ar: 'سارة علي', patient_number: 'P-SCHED-1' }, channel: 'whatsapp', sent_by: receptionist.userId,
        error_message: 'message.fail.provider: x', failed_at: new Date(),
      });
      expect(await notificationsOf(receptionist.userId)).toHaveLength(1);
    });

    const INSIDE_WINDOW = new Date('2030-03-10T07:00:00.000Z');

    it('tells nobody about an automatic message that failed', async () => {
      const row = await prisma.message.create({
        data: {
          branch_id: ctx.branchId, patient_id: patientId, template_type: 'appointment_reminder', channel: 'sms', recipient: '+966500001000', body: 'Hi',
          status: 'queued', trigger: 'appointment_reminder_24h', created_at: INSIDE_WINDOW,
        },
      });
      failNext('sms', 'permanent', 'refused');
      // E1 (MSG-03): an automatic message is sent inside the clinic's message window (08:00-21:00 local) - 10:00 in Riyadh, whatever the clock says now.
      await expect(processMessage(row.id, INSIDE_WINDOW)).rejects.toBeInstanceOf(UnrecoverableError);
      expect(await prisma.notification.count()).toBe(0);
    });
  });

  describe('the daily summary of failed automatic messages (rule 23 (c))', () => {
    const failedAutomatic = (created_at: Date, over: Record<string, unknown> = {}) =>
      prisma.message.create({
        data: {
          branch_id: ctx.branchId, patient_id: patientId, template_type: 'appointment_reminder', channel: 'sms', recipient: '+966500001000', body: 'Hi',
          status: 'failed', failed_at: created_at, trigger: 'appointment_reminder_24h', created_at, ...over,
        },
      });

    it('tells each Message Templates Write holder once at the window’s start — yesterday’s count, linked to the log', async () => {
      const day = '2031-03-09';
      await failedAutomatic(at(day, '10:00'));
      await failedAutomatic(at(day, '23:30'));
      // Not counted: another day, a manual failure, an automatic message skipped.
      await failedAutomatic(at('2031-03-08', '23:59'));
      await failedAutomatic(at('2031-03-10', '00:30'));
      await failedAutomatic(at(day, '11:00'), { trigger: null, sent_by: receptionist.userId, template_type: 'general' });
      await failedAutomatic(at(day, '12:00'), { status: 'skipped', failed_at: null, error_message: 'message.skip.opted_out' });
      const inactive = await createUserWithRoles(app, ctx, ['admin']);
      await prisma.user.update({ where: { id: inactive.userId }, data: { status: 'inactive' } });

      const result = await runTick(at('2031-03-10', '08:05'));
      expect(result.notifications).toBe(2);
      const key = `failed-summary:${ctx.organizationId}:${day}`;
      for (const user of [ctx.userId, admin.userId]) {
        const rows = await notificationsOf(user);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          type: 'system', title_key: 'notification.failed_summary.title', body_key: 'notification.failed_summary.body', event_key: key,
          action_url: `/messages?status=failed&automatic=true&date_from=${day}&date_to=${day}`,
        });
        expect(rows[0].params).toEqual({ count: 2, date: day });
      }
      for (const user of [receptionist.userId, drA.id, accountant.userId, inactive.userId]) expect(await notificationsOf(user)).toHaveLength(0);

      expect((await list(admin.token)).body.data.items[0]).toMatchObject({
        title: 'Automatic messages not sent', body: `2 automatic messages could not be sent on ${formatDate(day, 'en')}`,
      });
      expect((await list(admin.token, '', 'ar')).body.data.items[0]).toMatchObject({
        title: 'رسائل تلقائية لم تُرسل', body: `تعذّر إرسال رسالتين تلقائيتين يوم ${arabicIndicDigits(formatDate(day, 'ar'))}`,
      });

      // Later ticks of the day add nothing — nor does one that lost its mark (the event key is unique per user).
      expect((await runTick(at('2031-03-10', '08:06'))).notifications).toBe(0);
      const marks = await redis.keys('comm:failed-summary:*');
      if (marks.length) await redis.del(...marks);
      expect((await runTick(at('2031-03-10', '12:00'))).notifications).toBe(0);
      expect(await prisma.notification.count({ where: { event_key: key } })).toBe(2);
    });

    it('waits for the send window, and says nothing on a day without a failure', async () => {
      await failedAutomatic(at('2031-04-11', '15:00'));
      expect((await runTick(at('2031-04-12', '07:59'))).notifications).toBe(0);
      expect((await runTick(at('2031-04-12', '08:00'))).notifications).toBe(2);
      expect((await notificationsOf(ctx.userId))[0].params).toEqual({ count: 1, date: '2031-04-11' });

      expect((await runTick(at('2031-04-21', '09:00'))).notifications).toBe(0);
      expect(await prisma.notification.count({ where: { event_key: { contains: '2031-04-20' } } })).toBe(0);
    });

    it('counts each branch’s failures for the holders of that branch (the log they open is their branch’s)', async () => {
      const branch = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'North', code: 'NORTH' } });
      const northPatient = await prisma.patient.create({
        data: { branch_id: branch.id, patient_number: 'P-NORTH-1', first_name: 'Ali', last_name: 'Omar', phone: '+966500002000', gender: 'male', date_of_birth: new Date('1980-01-01') },
      });
      const northAdmin = await prisma.user.create({
        data: {
          organization_id: ctx.organizationId, branch_id: branch.id, email: 'north-admin@test.clinic', password_hash: 'x', first_name: 'North', last_name: 'Admin',
          user_roles: { create: [{ role_id: ctx.roles.admin }] },
        },
      });
      const day = '2031-05-05';
      await failedAutomatic(at(day, '10:00'), { branch_id: branch.id, patient_id: northPatient.id });
      await failedAutomatic(at(day, '11:00'), { branch_id: branch.id, patient_id: northPatient.id });
      await failedAutomatic(at(day, '12:00'));

      expect((await runTick(at('2031-05-06', '08:30'))).notifications).toBe(3);
      expect((await notificationsOf(northAdmin.id))[0].params).toEqual({ count: 2, date: day });
      expect((await notificationsOf(ctx.userId))[0].params).toEqual({ count: 1, date: day });
      expect((await notificationsOf(admin.userId))[0].params).toEqual({ count: 1, date: day });
    });
  });

  describe('reading (FR-030)', () => {
    it('lists the caller’s own, newest first by (created_at, id), paged, with the unread count; filters unread / read', async () => {
      const make = (user_id: string, created_at: Date, is_read = false) =>
        prisma.notification.create({
          data: {
            organization_id: ctx.organizationId, user_id, type: 'system', title_key: 'notification.failed_summary.title', body_key: 'notification.failed_summary.body',
            params: { count: 1, date: '2031-01-01' }, created_at, is_read, read_at: is_read ? created_at : null,
          },
        });
      const oldUnread = await make(drA.id, new Date('2031-01-01T08:00:00Z'));
      const newRead = await make(drA.id, new Date('2031-01-03T08:00:00Z'), true);
      const newUnread = await make(drA.id, new Date('2031-01-02T08:00:00Z'));
      await make(drB.id, new Date('2031-01-04T08:00:00Z'));

      const all = await list(drA.token);
      expect(all.body.data).toMatchObject({ total: 3, unread_count: 2 });
      // #825: the order is `(created_at, id)` newest first, and nothing else. It used to sort unread-first, which is an order the reader changes by
      // reading - the list reordered under a cursor and the page after it repeated or skipped rows. So `newRead` (03) leads, then `newUnread` (02),
      // then `oldUnread` (01), whatever their read state.
      expect((all.body.data.items as Item[]).map((i) => i.id)).toEqual([newRead.id, newUnread.id, oldUnread.id]);
      expect((all.body.data.items as Item[])[0]).toMatchObject({ is_read: true, read_at: newRead.created_at.toISOString() });

      // The second row of the same order: `newUnread` (02) follows `newRead` (03). Offset paging still answers, because an installed client may send
      // `skip`; a caller holding a cursor is on the stable path and the cursor wins (see the cursor cases).
      const page = await list(drA.token, '?skip=1&take=1');
      expect(page.body.data).toMatchObject({ total: 3, skip: 1, take: 1, unread_count: 2 });
      expect((page.body.data.items as Item[]).map((i) => i.id)).toEqual([newUnread.id]);

      const unread = await list(drA.token, '?unread=true');
      expect(unread.body.data).toMatchObject({ total: 2, unread_count: 2 });
      expect((await list(drA.token, '?unread=false')).body.data.items.map((i: Item) => i.id)).toEqual([newRead.id]);
      expect((await list(drA.token, '?unread=')).body.data.total).toBe(3);

      for (const bad of ['?unread=maybe', '?take=0', '?take=101', '?skip=-1']) {
        const res = await list(drA.token, bad);
        expect(res.status).toBe(422);
      }
    });

    it('is self-service: any signed-in member reads their own list (no grant needed)', async () => {
      const res = await list(accountant.token);
      expect(res.status).toBe(200);
      // `next_cursor` is null because this page is not full. A full page always carries one - including the last full page, whose follow-up request
      // comes back empty, and that empty answer is how a client learns it reached the end. A short page points at nothing.
      expect(res.body.data).toEqual({ items: [], total: 0, skip: 0, take: 25, unread_count: 0, next_cursor: null });
      expect((await request(app).get('/api/v1/notifications')).status).toBe(401);
    });
  });

  describe('marking read', () => {
    it('marks the caller’s notification read (audited); again changes nothing; anyone else’s is not found', async () => {
      await notificationService.create(drA.id, input());
      const [row] = await notificationsOf(drA.id);
      const res = await readOne(drA.token, row.id);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ id: row.id, is_read: true, title: 'New appointment' });
      expect(res.body.data.read_at).not.toBeNull();
      const stored = await prisma.notification.findUniqueOrThrow({ where: { id: row.id } });
      expect(stored).toMatchObject({ is_read: true });
      const entry = await waitForAudit({ entity_type: 'notification', entity_id: row.id, action: 'update' });
      expect(entry).toMatchObject({ user_id: drA.id, organization_id: ctx.organizationId });
      expect(entry.changes).toEqual({ is_read: { before: false, after: true } });

      const again = await readOne(drA.token, row.id);
      expect(again.status).toBe(200);
      expect(again.body.data.read_at).toBe(stored.read_at?.toISOString());

      const other = await readOne(drB.token, row.id);
      expect(other.status).toBe(404);
      expect(other.body.message).toBe(msg('notification.not_found'));
      expect((await readOne(drA.token, '00000000-0000-4000-8000-000000000000')).status).toBe(404);
      expect((await readOne(drA.token, 'not-a-uuid')).status).toBe(422);
      const withBody = await request(app).put(`/api/v1/notifications/${row.id}/read`).set(bearer(drA.token)).send({ is_read: false });
      expect(withBody.status).toBe(422);
      expect(withBody.body.error).toEqual([{ field: 'body', message: msg('validation.no_body') }]);
    });

    it('marks every unread one of the caller read — nobody else’s — and records how many', async () => {
      await notificationService.create(drA.id, input());
      await notificationService.create(drA.id, input());
      await notificationService.create(drB.id, input());
      const res = await readAll(drA.token);
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({ updated: 2, unread_count: 0 });
      expect((await list(drA.token)).body.data.unread_count).toBe(0);
      expect((await list(drB.token)).body.data.unread_count).toBe(1);
      const entry = await waitForAudit({ entity_type: 'notification', entity_id: drA.id, action: 'update' });
      expect(entry.changes).toEqual({ count: { before: null, after: 2 } });

      expect((await readAll(drA.token)).body.data).toEqual({ updated: 0, unread_count: 0 });
      expect((await request(app).put('/api/v1/notifications/read-all').set(bearer(drA.token)).send({ all: true })).status).toBe(422);
    });
  });

  it('caches the unread count for a minute and clears it whenever the user’s notifications change (FR-031, SC-007)', async () => {
    await notificationService.create(drA.id, input());
    expect((await list(drA.token)).body.data.unread_count).toBe(1);
    const ttl = await redis.ttl(countKey(ctx.organizationId, drA.id));
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(60);

    // A row written behind the service's back is not counted until the cache is cleared…
    await prisma.notification.create({
      data: { organization_id: ctx.organizationId, user_id: drA.id, type: 'system', title_key: 'notification.failed_summary.title', body_key: 'notification.failed_summary.body' },
    });
    expect((await list(drA.token)).body.data.unread_count).toBe(1);
    // …which a new notification does, and so does a read.
    await notificationService.create(drA.id, input());
    expect((await list(drA.token)).body.data.unread_count).toBe(3);
    const [first] = await notificationsOf(drA.id);
    await readOne(drA.token, first.id);
    expect((await list(drA.token)).body.data.unread_count).toBe(2);
  });

  it('notifies active members of the organisation only', async () => {
    const inactive = await createUserWithRoles(app, ctx, ['doctor']);
    await prisma.user.update({ where: { id: inactive.userId }, data: { status: 'inactive' } });
    expect(await notificationService.create(inactive.userId, input())).toBe(false);
    expect(await notificationService.createForUsers([drA.id, drA.id, inactive.userId], input())).toBe(1);
    expect(await notificationService.create(drA.id, input({ organization_id: '00000000-0000-4000-8000-000000000000' }))).toBe(false);
  });

  it('deletes read notifications older than 90 days at the daily cleanup — never unread ones (FR-033)', async () => {
    const now = new Date('2031-06-01T00:00:00.000Z');
    const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);
    const make = (created_at: Date, is_read: boolean) =>
      prisma.notification.create({
        data: { organization_id: ctx.organizationId, user_id: drA.id, type: 'system', title_key: 't', body_key: 'b', created_at, is_read, read_at: is_read ? created_at : null },
      });
    const oldRead = await make(daysAgo(91), true);
    const oldUnread = await make(daysAgo(200), false);
    const recentRead = await make(daysAgo(89), true);
    expect(await runCleanup(now)).toMatchObject({ notifications: 1 }); // `swept` (claim/lock rows, #270) is 0 here and not what this case is about
    expect((await notificationsOf(drA.id)).map((r) => r.id).sort()).toEqual([oldUnread.id, recentRead.id].sort());
    expect(await prisma.notification.findUnique({ where: { id: oldRead.id } })).toBeNull();
  });
});
