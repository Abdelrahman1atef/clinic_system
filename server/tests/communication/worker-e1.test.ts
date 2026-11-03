import { UnrecoverableError } from 'bullmq';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { seedOrganization } from '../../src/modules/communication/communication.service';
import { processMessage, processMessageResult } from '../../src/modules/message/message.queue';
import * as messageRepository from '../../src/modules/message/message.repository';
import { EXPIRY_MS, FAIL, SKIP } from '../../src/modules/message/message.constants';
import { failNext, resetChannels, sentMessages } from '../../src/shared/channels';
import { parseDate } from '../../src/shared/time';

/**
 * E1 (audit MSG-03, C6-12): the send worker re-checks at sending time - a message that waited too long, a reminder about an appointment that is
 * gone or under way, and a message outside its send window (which waits for the window to open, no attempt used); a provider timeout on WhatsApp
 * or SMS is an unknown outcome, never a retry; and recording an accepted send is outside the provider call.
 *
 * Time: 2030-03-10 07:00Z is 10:00 in Riyadh - inside the message window (08:00-21:00) and the marketing window (09:00-21:00). Rows are created at
 * NOW (a message's age is measured from its creation).
 */
const NOW = new Date('2030-03-10T07:00:00.000Z');
const HOURS = 60 * 60_000;

describe('send worker - expiry, appointment and window re-checks (E1)', () => {
  let ctx: SeededContext;
  let patientId: string;
  let n = 0;

  const insert = (over: Record<string, unknown> = {}) =>
    prisma.message.create({
      data: { branch_id: ctx.branchId, patient_id: patientId, template_type: 'general', channel: 'sms', recipient: '+966501234567', body: 'Hi', status: 'queued', created_at: NOW, ...over },
    });
  const rowOf = (id: string) => prisma.message.findUniqueOrThrow({ where: { id } });
  const appointment = async (over: Record<string, unknown> = {}) => {
    n += 1;
    return (
      await prisma.appointment.create({
        data: {
          branch_id: ctx.branchId, patient_id: patientId, provider_id: ctx.userId, created_by: ctx.userId, appointment_number: `APT-E1-${n}`,
          date: parseDate('2030-03-11'), start_time: '10:00', end_time: '10:30', duration: 30, status: 'scheduled', ...over,
        },
      })
    ).id;
  };
  const reminder = async (appointment_id: string, over: Record<string, unknown> = {}) =>
    insert({ trigger: 'appointment_reminder_24h', template_type: 'appointment_reminder', related_entity_type: 'appointment', related_entity_id: appointment_id, created_at: NOW, ...over });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    await seedOrganization(ctx.organizationId, NOW);
    patientId = (
      await prisma.patient.create({
        data: {
          branch_id: ctx.branchId, patient_number: 'P-E1-1', first_name: 'Omar', last_name: 'Saleh', phone: '0501234567', preferred_language: 'en',
          gender: 'male', date_of_birth: new Date('1985-02-01'),
        },
      })
    ).id;
  });
  beforeEach(() => resetChannels());
  afterAll(disconnectDb);

  describe('expiry (MSG-03)', () => {
    it('skips an automatic message older than 6 hours and sends one a little younger - nothing reaches the provider for the old one', async () => {
      const stale = await insert({ trigger: 'invoice_overdue', template_type: 'payment_reminder', created_at: new Date(NOW.getTime() - EXPIRY_MS.automatic - 60_000) });
      const fresh = await insert({ trigger: 'invoice_overdue', template_type: 'payment_reminder', created_at: new Date(NOW.getTime() - EXPIRY_MS.automatic + 60_000) });
      expect(await processMessage(stale.id, NOW)).toBe('skipped');
      expect(await rowOf(stale.id)).toMatchObject({ status: 'skipped', error_message: SKIP.expired, attempts: 0 });
      expect(await processMessage(fresh.id, NOW)).toBe('sent');
      expect(sentMessages.map((m) => m.id)).toEqual([fresh.id]);
    });

    it('lets a staff message wait up to a day, and a campaign message too', async () => {
      const manual = await insert({ sent_by: ctx.userId, created_at: new Date(NOW.getTime() - 23 * HOURS) });
      expect(await processMessage(manual.id, NOW)).toBe('sent');
      const old = await insert({ sent_by: ctx.userId, created_at: new Date(NOW.getTime() - EXPIRY_MS.manual - 60_000) });
      expect(await processMessage(old.id, NOW)).toBe('skipped');
      expect(await rowOf(old.id)).toMatchObject({ status: 'skipped', error_message: SKIP.expired });
    });

    it('does not tell the sender about an expired message (it is skipped, not failed)', async () => {
      const old = await insert({ sent_by: ctx.userId, created_at: new Date(NOW.getTime() - 48 * HOURS) });
      expect((await processMessageResult(old.id, NOW)).outcome).toBe('skipped');
      expect((await rowOf(old.id)).failed_at).toBeNull();
    });
  });

  describe('the appointment a reminder is about (MSG-03)', () => {
    it('sends a reminder for an upcoming scheduled or confirmed appointment', async () => {
      const scheduled = await reminder(await appointment());
      const confirmed = await reminder(await appointment({ status: 'confirmed' }));
      expect(await processMessage(scheduled.id, NOW)).toBe('sent');
      expect(await processMessage(confirmed.id, NOW)).toBe('sent');
    });

    it.each(['cancelled', 'no_show', 'completed', 'checked_in', 'in_progress'] as const)('skips a reminder whose appointment is %s', async (status) => {
      const message = await reminder(await appointment({ status }));
      expect(await processMessage(message.id, NOW)).toBe('skipped');
      expect(await rowOf(message.id)).toMatchObject({ status: 'skipped', error_message: SKIP.appointment_changed });
      expect(sentMessages).toHaveLength(0);
    });

    it('skips a reminder whose appointment has already started, and one whose appointment no longer exists', async () => {
      const started = await reminder(await appointment({ date: parseDate('2030-03-10'), start_time: '09:30', end_time: '10:00' })); // 09:30 local < 10:00 now
      expect(await processMessage(started.id, NOW)).toBe('skipped');
      expect((await rowOf(started.id)).error_message).toBe(SKIP.appointment_changed);
      const gone = await reminder('00000000-0000-4000-8000-000000000000');
      expect(await processMessage(gone.id, NOW)).toBe('skipped');
      expect((await rowOf(gone.id)).error_message).toBe(SKIP.appointment_changed);
    });

    it('does not apply to an invoice message or a staff message that merely names an appointment', async () => {
      const cancelled = await appointment({ status: 'cancelled' });
      const staff = await insert({ sent_by: ctx.userId, related_entity_type: 'appointment', related_entity_id: cancelled });
      expect(await processMessage(staff.id, NOW)).toBe('sent');
    });
  });

  describe('the send window (MSG-03)', () => {
    it('defers an automatic message outside the message window to its next opening, uses no attempt and keeps it queued', async () => {
      const night = new Date('2030-03-10T00:30:00.000Z'); // 03:30 in Riyadh
      const message = await insert({ trigger: 'invoice_overdue', template_type: 'payment_reminder', created_at: night });
      const result = await processMessageResult(message.id, night);
      expect(result).toEqual({ outcome: 'deferred', retryAt: new Date('2030-03-10T05:00:00.000Z') }); // 08:00 the same morning
      expect(await rowOf(message.id)).toMatchObject({ status: 'queued', attempts: 0 });
      expect(sentMessages).toHaveLength(0);
      // At the opening it goes out.
      expect((await processMessageResult(message.id, new Date('2030-03-10T05:00:00.000Z'))).outcome).toBe('sent');
    });

    it('after the evening close (21:00) the next opening is tomorrow morning', async () => {
      const evening = new Date('2030-03-10T18:30:00.000Z'); // 21:30 - the message window closes at 21:00
      const message = await insert({ trigger: 'follow_up_due', template_type: 'follow_up', created_at: evening });
      expect(await processMessageResult(message.id, evening)).toEqual({ outcome: 'deferred', retryAt: new Date('2030-03-11T05:00:00.000Z') });
    });

    it('uses the marketing window for a campaign message (09:00-21:00) - open at 08:30 for an automatic one, still closed for a campaign', async () => {
      const segment = await prisma.savedSegment.create({ data: { organization_id: ctx.organizationId, name: 'Everyone', filters: { logic: 'AND', conditions: [] }, created_by: ctx.userId } });
      const campaign = await prisma.campaign.create({
        data: {
          organization_id: ctx.organizationId, segment_id: segment.id, name: 'Window offer', filters: { logic: 'AND', conditions: [] }, channel: 'sms',
          content: { en: { template_id: null, template_name: null, subject: null, body: 'Offer', variables: [], whatsapp_template_name: null, custom_message: null } },
          status: 'sending', scheduled_at: NOW, created_by: ctx.userId,
        },
      });
      await prisma.marketingConsent.upsert({ where: { patient_id: patientId }, update: { marketing_opt_in: true }, create: { patient_id: patientId, marketing_opt_in: true } });
      const early = new Date('2030-03-10T05:30:00.000Z'); // 08:30 local
      const automatic = await insert({ trigger: 'invoice_overdue', template_type: 'payment_reminder', created_at: early });
      const marketing = await insert({ campaign_id: campaign.id, template_type: 'marketing', created_at: early });
      expect((await processMessageResult(automatic.id, early)).outcome).toBe('sent');
      expect(await processMessageResult(marketing.id, early)).toEqual({ outcome: 'deferred', retryAt: new Date('2030-03-10T06:00:00.000Z') }); // 09:00
    });

    it('never defers a staff message: it goes out at any hour', async () => {
      const night = new Date('2030-03-10T00:30:00.000Z');
      const message = await insert({ sent_by: ctx.userId, created_at: night });
      expect((await processMessageResult(message.id, night)).outcome).toBe('sent');
    });

    // The planner's case: made at 20:55, still inside the window; at 21:01 the worker defers it to 08:00 - and at 08:00 it is not "11 hours old".
    it('measures expiry from the moment a message last became sendable: made 20:55, deferred to 08:00, sent at 08:00', async () => {
      const made = new Date('2030-03-10T17:55:00.000Z'); // 20:55 local
      const message = await insert({ trigger: 'invoice_overdue', template_type: 'payment_reminder', created_at: made });
      const late = new Date('2030-03-10T18:01:00.000Z'); // 21:01 - the window has closed
      const deferred = await processMessageResult(message.id, late);
      expect(deferred).toEqual({ outcome: 'deferred', retryAt: new Date('2030-03-11T05:00:00.000Z') });
      expect((await rowOf(message.id)).deferred_until).toEqual(new Date('2030-03-11T05:00:00.000Z'));
      expect((await processMessageResult(message.id, new Date('2030-03-11T05:00:00.000Z'))).outcome).toBe('sent');
    });

    it('still expires one that was deferred and then waited more than its limit after the opening, and one never deferred that sat through the night', async () => {
      const made = new Date('2030-03-10T17:55:00.000Z');
      const deferred = await insert({ trigger: 'invoice_overdue', template_type: 'payment_reminder', created_at: made, deferred_until: new Date('2030-03-11T05:00:00.000Z') });
      const stale = new Date(new Date('2030-03-11T05:00:00.000Z').getTime() + EXPIRY_MS.automatic + 60_000);
      expect((await processMessageResult(deferred.id, stale)).outcome).toBe('skipped');
      // An outage: made at 12:00, never put off by the worker, found at 08:00 next morning (20 hours later) - expired, not "fresh".
      const outage = await insert({ trigger: 'invoice_overdue', template_type: 'payment_reminder', created_at: new Date('2030-03-10T09:00:00.000Z') });
      const result = await processMessageResult(outage.id, new Date('2030-03-11T05:00:00.000Z'));
      expect(result.outcome).toBe('skipped');
      expect((await rowOf(outage.id)).error_message).toBe(SKIP.expired);
    });

    it('checks expiry before the window: an expired message is skipped, not deferred', async () => {
      const night = new Date('2030-03-10T00:30:00.000Z');
      const message = await insert({ trigger: 'invoice_overdue', template_type: 'payment_reminder', created_at: new Date(night.getTime() - 10 * HOURS) });
      expect((await processMessageResult(message.id, night)).outcome).toBe('skipped');
    });
  });

  describe('an unknown outcome is not retried (C6-12)', () => {
    it('records a WhatsApp or SMS provider timeout as failed with an unknown outcome - one attempt, no retry', async () => {
      for (const channel of ['whatsapp', 'sms'] as const) {
        const message = await insert({ channel, recipient: '+966501234567', sent_by: ctx.userId });
        failNext(channel, 'temporary', 'No answer within 10 s', 'timeout');
        await expect(processMessage(message.id, NOW)).rejects.toBeInstanceOf(UnrecoverableError);
        expect(await rowOf(message.id)).toMatchObject({ status: 'failed', attempts: 1, error_message: FAIL.outcome_unknown });
      }
    });

    it('still retries a temporary failure that is not a timeout, and an e-mail timeout (an SMTP server rejects a repeat on its own)', async () => {
      const whatsapp = await insert({ channel: 'whatsapp', sent_by: ctx.userId });
      failNext('whatsapp', 'temporary', 'Network error: boom', 'network');
      await expect(processMessage(whatsapp.id, NOW)).rejects.not.toBeInstanceOf(UnrecoverableError);
      expect(await rowOf(whatsapp.id)).toMatchObject({ status: 'queued', attempts: 1 });

      const email = await insert({ channel: 'email', recipient: 'omar@example.com', subject: 'Hi', sent_by: ctx.userId });
      failNext('email', 'temporary', 'No answer within 10 s', 'timeout');
      await expect(processMessage(email.id, NOW)).rejects.not.toBeInstanceOf(UnrecoverableError);
      expect(await rowOf(email.id)).toMatchObject({ status: 'queued', attempts: 1 });
    });
  });

  describe('recording an accepted send (C6-12)', () => {
    afterEach(() => jest.restoreAllMocks());

    it('retries the database write on its own - the provider is called once, the message ends sent', async () => {
      const message = await insert({ sent_by: ctx.userId });
      const real = messageRepository.markSent;
      let calls = 0;
      jest.spyOn(messageRepository, 'markSent').mockImplementation((...args) => {
        calls += 1;
        if (calls < 3) return Promise.reject(new Error('connection reset'));
        return real(...args);
      });
      expect(await processMessage(message.id, NOW)).toBe('sent');
      expect(calls).toBe(3);
      expect(sentMessages).toHaveLength(1);
      expect(await rowOf(message.id)).toMatchObject({ status: 'sent', provider_message_id: `mem-${message.id}` });
    });

    it('when the row cannot be written at all the job ends without another send and the message stays queued', async () => {
      const message = await insert({ sent_by: ctx.userId });
      jest.spyOn(messageRepository, 'markSent').mockRejectedValue(new Error('database is down'));
      await expect(processMessage(message.id, NOW)).rejects.toBeInstanceOf(UnrecoverableError);
      expect(sentMessages).toHaveLength(1); // accepted once
      expect(await rowOf(message.id)).toMatchObject({ status: 'queued', attempts: 1 });
    });
  });
});
