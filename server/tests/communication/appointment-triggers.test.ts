import type { MessageTrigger } from '@prisma/client';
import { env } from '../../src/config/env';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { seedOrganization } from '../../src/modules/communication/communication.service';
import { runTick } from '../../src/modules/communication/communication.triggers';
import {
  CLEANUP_JOB, CLEANUP_PATTERN, TICK_JOB, TICK_PATTERN, closeCommunication, communicationQueue, scheduleCommunicationJobs,
} from '../../src/modules/communication/communication.queue';
import { TRIGGERS, TRIGGER_DEFAULTS } from '../../src/modules/communication/communication.constants';
import { messagesQueue } from '../../src/modules/message/message.queue';
import { formatDate, formatTime } from '../../src/shared/message-placeholders';
import { resetChannels } from '../../src/shared/channels';
import { fromMinutes, parseDate, toMinutes } from '../../src/shared/time';

/**
 * 023 US2 T030 (MVP v1.18 §13 rules 14–17, §21 Communication #1, #4–#6, #9–#11, research R5, SC-002): the appointment
 * confirmation and the 24-hour / 2-hour reminders, evaluated by `runTick(now)` with a fixed clock — once at their mark
 * (two concurrent ticks still create one message), never for an appointment cancelled, missed or checked in, the
 * rebooked appointment confirmed and reminded instead of the old one, only inside the send window (a message due before
 * it opens waits, unless its sending period ends first), the next channel when one is opted out or not set up, `skipped`
 * with the reason when none works, the other language's template as a fallback, one reminder per patient and day naming
 * the earlier appointment, and nothing for marks before a trigger was switched on.
 *
 * Every test works on its own days (Asia/Riyadh, UTC+3, no DST), so the ticks of one test never reach another's
 * appointments; assertions are per patient.
 */

const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+03:00`);
const SEED_AT = at('2030-01-01', '00:00');

type Trigger = MessageTrigger;

describe('automatic appointment messages (the tick)', () => {
  let ctx: SeededContext;
  let n = 0;

  const newPatient = async (over: Record<string, unknown> = {}) => {
    n += 1;
    return (
      await prisma.patient.create({
        data: {
          branch_id: ctx.branchId, patient_number: `P-AT-${n}`, first_name: 'Lina', last_name: 'Hassan', phone: `05${String(10_000_000 + n)}`,
          preferred_language: 'en', gender: 'female', date_of_birth: new Date('1990-05-01'), ...over,
        },
      })
    ).id;
  };

  /** An appointment of `patient` on `day` at `start`, booked at `bookedAt`. */
  const book = async (patient_id: string, day: string, start: string, bookedAt: Date, over: Record<string, unknown> = {}) => {
    n += 1;
    return (
      await prisma.appointment.create({
        data: {
          branch_id: ctx.branchId, patient_id, provider_id: ctx.userId, created_by: ctx.userId, appointment_number: `APT-AT-${n}`,
          date: parseDate(day), start_time: start, end_time: fromMinutes(toMinutes(start) + 30), duration: 30, status: 'scheduled', created_at: bookedAt, ...over,
        },
      })
    ).id;
  };

  const messagesOf = (patient_id: string, trigger?: Trigger) =>
    prisma.message.findMany({ where: { patient_id, ...(trigger ? { trigger } : {}) }, orderBy: [{ created_at: 'asc' }, { id: 'asc' }] });

  const setAutomation = (trigger: Trigger, data: { is_enabled?: boolean; enabled_at?: Date | null; channels?: ('whatsapp' | 'sms' | 'email')[] }) =>
    prisma.messageAutomation.update({ where: { organization_id_trigger: { organization_id: ctx.organizationId, trigger } }, data });

  const withProviders = async (providers: Partial<Record<'WHATSAPP_PROVIDER' | 'SMS_PROVIDER', string>>, run: () => Promise<void>) => {
    const target = env as unknown as Record<string, string>;
    const saved = { WHATSAPP_PROVIDER: target.WHATSAPP_PROVIDER, SMS_PROVIDER: target.SMS_PROVIDER };
    Object.assign(target, providers);
    try {
      await run();
    } finally {
      Object.assign(target, saved);
    }
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    await seedOrganization(ctx.organizationId, SEED_AT);
  });
  beforeEach(async () => {
    resetChannels();
    // Rule 14 defaults, switched on before every test's days.
    for (const trigger of TRIGGERS) {
      const d = TRIGGER_DEFAULTS[trigger];
      await setAutomation(trigger, { is_enabled: d.is_enabled, channels: [...d.channels], enabled_at: d.is_enabled ? SEED_AT : null });
    }
  });
  afterAll(disconnectDb);

  it('confirms a future scheduled or confirmed appointment booked after the switch-on — not a walk-in, a time already here, or a booking before', async () => {
    await setAutomation('appointment_confirmation', { enabled_at: at('2030-04-01', '08:30') });
    const booked = await newPatient();
    const bookedId = await book(booked, '2030-04-03', '10:00', at('2030-04-01', '09:00'));
    const confirmed = await newPatient();
    await book(confirmed, '2030-04-10', '11:00', at('2030-04-01', '09:00'), { status: 'confirmed' });
    const walkIn = await newPatient();
    await book(walkIn, '2030-04-01', '09:00', at('2030-04-01', '09:00'), { status: 'checked_in' });
    const soon = await newPatient();
    await book(soon, '2030-04-01', '09:10', at('2030-04-01', '09:00'));
    const before = await newPatient();
    await book(before, '2030-04-05', '10:00', at('2030-04-01', '08:00'));

    const result = await runTick(at('2030-04-01', '09:01'));
    expect(result).toMatchObject({ organizations: 1, queued: 2, skipped: 0 });

    const [message] = await messagesOf(booked);
    expect(message).toMatchObject({
      trigger: 'appointment_confirmation', template_type: 'appointment_confirmation', status: 'queued', channel: 'whatsapp', sent_by: null,
      dedup_key: `conf:${bookedId}`, related_entity_type: 'appointment', related_entity_id: bookedId, language: 'en',
    });
    expect(message.recipient).toMatch(/^\+9665\d{8}$/);
    expect(message.body).toContain(`is confirmed for ${formatDate('2030-04-03', 'en')} at ${formatTime('10:00', 'en')}`);
    expect(message.body).toContain('Admin User');
    expect((await messagesQueue().getJob(message.id))?.data).toMatchObject({ id: message.id });
    expect(await messagesOf(confirmed, 'appointment_confirmation')).toHaveLength(1);
    for (const patient of [walkIn, soon, before]) expect(await messagesOf(patient)).toHaveLength(0);

    // The next tick creates nothing more.
    expect(await runTick(at('2030-04-01', '09:02'))).toMatchObject({ queued: 0, skipped: 0 });
    expect(await messagesOf(booked)).toHaveLength(1);
  });

  it('sends the 24-hour reminder once at its mark, even when two ticks run at once (SC-002)', async () => {
    const patient = await newPatient();
    const appointment = await book(patient, '2030-04-16', '10:00', at('2030-04-10', '12:00'));

    await runTick(at('2030-04-15', '09:59'));
    expect(await messagesOf(patient, 'appointment_reminder_24h')).toHaveLength(0);

    await Promise.all([runTick(at('2030-04-15', '10:00')), runTick(at('2030-04-15', '10:00'))]);
    await runTick(at('2030-04-15', '10:01'));
    const reminders = await messagesOf(patient, 'appointment_reminder_24h');
    expect(reminders).toHaveLength(1);
    expect(reminders[0]).toMatchObject({ dedup_key: `r24:${patient}:2030-04-16:10:00`, related_entity_id: appointment, template_type: 'appointment_reminder', status: 'queued' });
    expect(reminders[0].body).toContain(`on ${formatDate('2030-04-16', 'en')} at ${formatTime('10:00', 'en')}`);
  });

  it('creates exactly one confirmation and one 24-hour reminder per booking for a batch, ticks running twice at once (SC-002)', async () => {
    const patients: string[] = [];
    for (let i = 0; i < 20; i += 1) {
      const patient = await newPatient();
      patients.push(patient);
      await book(patient, '2030-04-22', '10:00', at('2030-04-20', '09:00'));
    }
    const count = (trigger: Trigger) => prisma.message.count({ where: { patient_id: { in: patients }, trigger } });

    const first = await Promise.all([runTick(at('2030-04-20', '09:01')), runTick(at('2030-04-20', '09:01'))]);
    expect(first[0].queued + first[1].queued).toBe(20);
    expect(await count('appointment_confirmation')).toBe(20);

    const second = await Promise.all([runTick(at('2030-04-21', '10:00')), runTick(at('2030-04-21', '10:00'))]);
    expect(second[0].queued + second[1].queued).toBe(20);
    expect(await count('appointment_reminder_24h')).toBe(20);
    const keys = await prisma.message.findMany({ where: { patient_id: { in: patients } }, select: { dedup_key: true } });
    expect(new Set(keys.map((k) => k.dedup_key)).size).toBe(40);
  }, 60_000);

  it('sends no 24-hour reminder for a booking after the mark, nor for an appointment cancelled, missed or checked in (§21 #5)', async () => {
    const late = await newPatient();
    await book(late, '2030-05-02', '10:00', at('2030-05-01', '12:00'));
    await runTick(at('2030-05-01', '12:01'));
    await runTick(at('2030-05-01', '13:00'));
    expect(await messagesOf(late, 'appointment_confirmation')).toHaveLength(1);
    expect(await messagesOf(late, 'appointment_reminder_24h')).toHaveLength(0);

    const stopped: string[] = [];
    for (const status of ['cancelled', 'no_show', 'checked_in'] as const) {
      const patient = await newPatient();
      stopped.push(patient);
      await book(patient, '2030-05-02', '11:00', at('2030-04-25', '09:00'), { status });
    }
    await runTick(at('2030-05-01', '11:00'));
    for (const patient of stopped) expect(await messagesOf(patient)).toHaveLength(0);
  });

  it('stops the old appointment and confirms and reminds the rebooked one (§21 #6)', async () => {
    const patient = await newPatient();
    const old = await book(patient, '2030-05-12', '10:00', at('2030-05-10', '09:00'));
    await runTick(at('2030-05-10', '09:01'));

    // 015's reschedule: the old one is cancelled, a new one is linked to it.
    await prisma.appointment.update({ where: { id: old }, data: { status: 'cancelled' } });
    const rebooked = await book(patient, '2030-05-13', '11:00', at('2030-05-10', '15:00'), { rescheduled_from: old });
    await runTick(at('2030-05-10', '15:01'));
    await runTick(at('2030-05-11', '10:00'));
    expect(await messagesOf(patient, 'appointment_reminder_24h')).toHaveLength(0);
    await runTick(at('2030-05-12', '11:00'));

    const messages = await messagesOf(patient);
    expect(messages.map((m) => [m.trigger, m.related_entity_id])).toEqual([
      ['appointment_confirmation', old],
      ['appointment_confirmation', rebooked],
      ['appointment_reminder_24h', rebooked],
    ]);
    expect(messages[2].dedup_key).toBe(`r24:${patient}:2030-05-13:11:00`);
  });

  it('sends the 2-hour reminder only when it is switched on', async () => {
    const patient = await newPatient();
    await book(patient, '2030-05-20', '12:00', at('2030-05-15', '09:00'));
    await runTick(at('2030-05-20', '10:00'));
    expect(await messagesOf(patient, 'appointment_reminder_2h')).toHaveLength(0);

    await setAutomation('appointment_reminder_2h', { is_enabled: true, enabled_at: at('2030-05-20', '09:00') });
    await runTick(at('2030-05-20', '10:01'));
    await runTick(at('2030-05-20', '10:02'));
    const reminders = await messagesOf(patient, 'appointment_reminder_2h');
    expect(reminders).toHaveLength(1);
    expect(reminders[0].dedup_key).toBe(`r2:${patient}:2030-05-20:12:00`);
  });

  // E1 (decision D19, audit C6-20): the reminder key carries the start of the patient's earliest appointment that day, so an appointment moved to another
  // time is reminded afresh, while a second appointment later the same day is still not (§21 #4, the test above).
  it('reminds an appointment again when it is moved to another time the same day', async () => {
    const patient = await newPatient();
    const appointment = await book(patient, '2030-06-16', '10:00', at('2030-06-10', '12:00'));
    await runTick(at('2030-06-15', '10:00'));
    expect((await messagesOf(patient, 'appointment_reminder_24h')).map((m) => m.dedup_key)).toEqual([`r24:${patient}:2030-06-16:10:00`]);

    await prisma.appointment.update({ where: { id: appointment }, data: { start_time: '15:00', end_time: '15:30' } });
    await runTick(at('2030-06-15', '15:01'));
    await runTick(at('2030-06-15', '15:02'));
    const reminders = await messagesOf(patient, 'appointment_reminder_24h');
    expect(reminders.map((m) => m.dedup_key)).toEqual([`r24:${patient}:2030-06-16:10:00`, `r24:${patient}:2030-06-16:15:00`]);
    expect(reminders[1].body).toContain(formatTime('15:00', 'en'));
  });

  it('creates nothing outside the send window: a reminder waits for it to open, and is dropped when its period ended first (§21 #10)', async () => {
    await setAutomation('appointment_reminder_2h', { is_enabled: true, enabled_at: SEED_AT });
    const early = await newPatient();
    const earlyId = await book(early, '2030-06-01', '08:30', at('2030-05-25', '09:00'));
    const tooEarly = await newPatient();
    await book(tooEarly, '2030-06-01', '07:30', at('2030-05-25', '09:00'));
    const evening = await newPatient();
    await book(evening, '2030-06-02', '21:30', at('2030-05-25', '09:00'));

    expect(await runTick(at('2030-06-01', '06:30'))).toMatchObject({ organizations: 0, queued: 0 });
    await runTick(at('2030-06-01', '07:59'));
    expect(await messagesOf(early)).toHaveLength(0);

    await runTick(at('2030-06-01', '08:00'));
    const reminders = await messagesOf(early, 'appointment_reminder_2h');
    expect(reminders).toHaveLength(1);
    expect(reminders[0].related_entity_id).toBe(earlyId);
    expect(await messagesOf(tooEarly, 'appointment_reminder_2h')).toHaveLength(0);

    // Due at 21:30 the evening before (the window closes at 21:00) → sent when it opens, still 2 hours ahead.
    await runTick(at('2030-06-01', '21:30'));
    expect(await messagesOf(evening, 'appointment_reminder_24h')).toHaveLength(0);
    await runTick(at('2030-06-02', '08:00'));
    expect(await messagesOf(evening, 'appointment_reminder_24h')).toHaveLength(1);
  });

  it('falls back to SMS when WhatsApp is opted out (§21 #1); every channel out or no number → one skipped row, never repeated', async () => {
    const smsOnly = await newPatient();
    await prisma.marketingConsent.create({ data: { patient_id: smsOnly, whatsapp_opt_in: false } });
    await book(smsOnly, '2030-06-11', '10:00', at('2030-06-01', '09:00'));
    const optedOut = await newPatient();
    await prisma.marketingConsent.create({ data: { patient_id: optedOut, whatsapp_opt_in: false, sms_opt_in: false } });
    await book(optedOut, '2030-06-11', '11:00', at('2030-06-01', '09:00'));
    const noNumber = await newPatient({ phone: '12345' });
    await book(noNumber, '2030-06-11', '12:00', at('2030-06-01', '09:00'));

    await runTick(at('2030-06-10', '10:00'));
    const [sms] = await messagesOf(smsOnly, 'appointment_reminder_24h');
    expect(sms).toMatchObject({ channel: 'sms', status: 'queued' });
    expect(sms.recipient).toMatch(/^\+9665\d{8}$/);

    expect(await runTick(at('2030-06-10', '11:00'))).toMatchObject({ skipped: 1 });
    await runTick(at('2030-06-10', '11:01'));
    const skipped = await messagesOf(optedOut);
    expect(skipped).toHaveLength(1);
    expect(skipped[0]).toMatchObject({ status: 'skipped', error_message: 'message.skip.opted_out', trigger: 'appointment_reminder_24h', recipient: '', body: '' });

    await runTick(at('2030-06-10', '12:00'));
    await runTick(at('2030-06-10', '12:30'));
    const none = await messagesOf(noNumber);
    expect(none).toHaveLength(1);
    // T2-5 (§21 Comm-2): the number on file ('12345') is unusable - that is a failure, not a skip (a patient with no number at all is still skipped: invalid-recipient.test.ts).
    expect(none[0]).toMatchObject({ status: 'failed', error_message: 'message.fail.invalid_recipient' });
  });

  it("uses the other language's default template when the patient's has none; with neither, skipped — no template (§21 #9)", async () => {
    const reminderTemplates = { organization_id: ctx.organizationId, type: 'appointment_reminder' as const };
    try {
      await prisma.messageTemplate.updateMany({ where: { ...reminderTemplates, language: 'en' }, data: { is_default: false } });
      const english = await newPatient();
      await book(english, '2030-06-21', '10:00', at('2030-06-15', '09:00'));
      await runTick(at('2030-06-20', '10:00'));
      const [message] = await messagesOf(english, 'appointment_reminder_24h');
      const arabic = await prisma.messageTemplate.findFirstOrThrow({ where: { organization_id: ctx.organizationId, seed_key: 'appointment_reminder.whatsapp.ar' } });
      expect(message).toMatchObject({ status: 'queued', channel: 'whatsapp', language: 'ar', template_id: arabic.id });
      expect(message.body.startsWith('تذكير')).toBe(true);

      await prisma.messageTemplate.updateMany({ where: reminderTemplates, data: { is_default: false } });
      const nobody = await newPatient();
      await book(nobody, '2030-06-21', '11:00', at('2030-06-15', '09:00'));
      await runTick(at('2030-06-20', '11:00'));
      const [skipped] = await messagesOf(nobody, 'appointment_reminder_24h');
      expect(skipped).toMatchObject({ status: 'skipped', error_message: 'message.skip.no_template', channel: 'whatsapp' });
    } finally {
      await prisma.messageTemplate.updateMany({ where: { ...reminderTemplates, seed_key: { not: null } }, data: { is_default: true } });
    }
  });

  it('reminds a patient with two appointments the same day once per reminder, naming the earlier one (§21 #4)', async () => {
    await setAutomation('appointment_reminder_2h', { is_enabled: true, enabled_at: SEED_AT });
    const patient = await newPatient();
    const morning = await book(patient, '2030-07-02', '09:00', at('2030-06-25', '09:00'));
    const afternoon = await book(patient, '2030-07-02', '15:00', at('2030-06-25', '09:00'));

    await runTick(at('2030-07-01', '09:00'));
    await runTick(at('2030-07-01', '15:00'));
    await runTick(at('2030-07-02', '08:00'));
    await runTick(at('2030-07-02', '13:00'));

    const daily = await messagesOf(patient);
    expect(daily.filter((m) => m.trigger === 'appointment_reminder_24h').map((m) => m.related_entity_id)).toEqual([morning]);
    expect(daily.filter((m) => m.trigger === 'appointment_reminder_2h').map((m) => m.related_entity_id)).toEqual([morning]);
    expect(daily.some((m) => m.related_entity_id === afternoon)).toBe(false);
  });

  it('creates nothing for a mark before the trigger was switched on (§21 #11)', async () => {
    await setAutomation('appointment_confirmation', { is_enabled: false });
    const before = await newPatient();
    await book(before, '2030-07-12', '10:00', at('2030-07-10', '09:00'));
    await runTick(at('2030-07-10', '09:01'));
    expect(await messagesOf(before)).toHaveLength(0);

    await setAutomation('appointment_confirmation', { is_enabled: true, enabled_at: at('2030-07-10', '09:30') });
    await runTick(at('2030-07-10', '09:31'));
    expect(await messagesOf(before)).toHaveLength(0);
    const after = await newPatient();
    await book(after, '2030-07-12', '11:00', at('2030-07-10', '09:40'));
    await runTick(at('2030-07-10', '09:41'));
    expect(await messagesOf(after, 'appointment_confirmation')).toHaveLength(1);

    // The 24-hour reminder switched on half an hour after its mark (10:00 the day before) → nothing for it.
    await setAutomation('appointment_reminder_24h', { is_enabled: true, enabled_at: at('2030-07-11', '10:30') });
    await runTick(at('2030-07-11', '10:31'));
    expect(await messagesOf(before, 'appointment_reminder_24h')).toHaveLength(0);
    // The 11:00 appointment's mark (11:00) comes after the switch-on → reminded.
    await runTick(at('2030-07-11', '11:00'));
    expect(await messagesOf(after, 'appointment_reminder_24h')).toHaveLength(1);
  });

  it('sends nothing to an inactive or deceased patient', async () => {
    for (const status of ['inactive', 'deceased'] as const) {
      const patient = await newPatient({ status });
      await book(patient, '2030-07-21', '10:00', at('2030-07-20', '09:00'));
      await runTick(at('2030-07-20', '09:01'));
      await runTick(at('2030-07-20', '10:00'));
      expect(await messagesOf(patient)).toHaveLength(0);
    }
  });

  it('passes over a channel that is not set up on the server; with none of the channels, nothing is created', async () => {
    const patient = await newPatient();
    await book(patient, '2030-07-31', '10:00', at('2030-07-25', '09:00'));
    await withProviders({ WHATSAPP_PROVIDER: 'none' }, async () => {
      await runTick(at('2030-07-30', '10:00'));
    });
    const [message] = await messagesOf(patient, 'appointment_reminder_24h');
    expect(message).toMatchObject({ channel: 'sms', status: 'queued' });

    const unreachable = await newPatient();
    await book(unreachable, '2030-07-31', '11:00', at('2030-07-25', '09:00'));
    await withProviders({ WHATSAPP_PROVIDER: 'none', SMS_PROVIDER: 'none' }, async () => {
      await runTick(at('2030-07-30', '11:00'));
    });
    expect(await messagesOf(unreachable)).toHaveLength(0);
  });

  it('schedules the tick every minute and the cleanup every day at 03:20 (research R4)', async () => {
    try {
      await scheduleCommunicationJobs();
      await scheduleCommunicationJobs();
      const q = communicationQueue();
      expect(await q.getJobScheduler(TICK_JOB)).toMatchObject({ pattern: TICK_PATTERN });
      expect(await q.getJobScheduler(CLEANUP_JOB)).toMatchObject({ pattern: CLEANUP_PATTERN });
      expect(await q.getJobSchedulersCount()).toBe(2);
      expect([TICK_PATTERN, CLEANUP_PATTERN]).toEqual(['* * * * *', '20 3 * * *']);
    } finally {
      const q = communicationQueue();
      await q.removeJobScheduler(TICK_JOB);
      await q.removeJobScheduler(CLEANUP_JOB);
      await q.obliterate({ force: true });
      await closeCommunication();
    }
  });
});
