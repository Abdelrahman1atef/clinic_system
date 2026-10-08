import request from 'supertest';
import { UnrecoverableError } from 'bullmq';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { env } from '../../src/config/env';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, bearer, type SeededContext } from '../setup/auth';
import { seedOrganization } from '../../src/modules/communication/communication.service';
import {
  SEND_JOB_OPTIONS, closeMessages, enqueueMessage, messagesQueue, processMessage, recoverQueued, startMessageWorker,
} from '../../src/modules/message/message.queue';
import { queueAutomatic } from '../../src/modules/message/message.service';
import { MAX_ATTEMPTS } from '../../src/modules/message/message.constants';
import { TemporaryChannelError, failNext, resetChannels, sentMessages } from '../../src/shared/channels';
import { registerMessageFailureListener, resetMessageFailureListeners, type MessageFailureEvent } from '../../src/shared/message-events';

/**
 * 023 US1 T021 (MVP v1.18 §13 rule 18, §21 #2, #3 and #7, research R4, SC-005): `processMessage` with the memory driver
 * — sent once with the provider's id; the state and the consent at sending time win; an unusable recipient fails at once
 * after one attempt; a temporary error is retried (rethrown) up to 4 attempts in all; a permanent error or the last
 * attempt fails the message, keeps the reason and tells the sender of a manual message (never an automatic one).
 */

const NOW = new Date('2026-10-08T07:00:00.000Z');

describe('message send worker', () => {
  let ctx: SeededContext;
  let receptionist: string;
  let receptionistId: string;
  let patientId: string;
  let failures: MessageFailureEvent[];

  const send = (body: Record<string, unknown>) => request(app).post('/api/v1/messages/send').set(bearer(receptionist)).send(body);
  const queued = async (body: Record<string, unknown> = {}) => {
    const res = await send({ patient_id: patientId, channel: 'whatsapp', body: 'Hello {{patient_first_name}}', ...body });
    expect(res.status).toBe(201);
    return res.body.data.id as string;
  };
  const rowOf = (id: string) => prisma.message.findUniqueOrThrow({ where: { id } });

  /** A message row written directly (an automatic one, or a recipient the API would refuse). */
  const insert = (over: Record<string, unknown> = {}) =>
    prisma.message.create({
      data: {
        branch_id: ctx.branchId, patient_id: patientId, template_type: 'general', channel: 'sms', recipient: '+966501234567', body: 'Hi', status: 'queued',
        ...over,
      },
    });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    await seedOrganization(ctx.organizationId, NOW);
    ({ token: receptionist, userId: receptionistId } = await createUserWithRoles(app, ctx, ['receptionist']));
    patientId = (
      await prisma.patient.create({
        data: {
          branch_id: ctx.branchId, patient_number: 'P-WRK-1', first_name: 'Omar', last_name: 'Saleh', phone: '0501234567', preferred_language: 'en',
          gender: 'male', date_of_birth: new Date('1985-02-01'),
        },
      })
    ).id;
    registerMessageFailureListener((event) => {
      failures.push(event);
    });
  });
  beforeEach(async () => {
    resetChannels();
    failures = [];
    const keys = await redis.keys('rl:msg:*');
    if (keys.length) await redis.del(...keys);
    await prisma.marketingConsent.deleteMany({});
    await prisma.patient.update({ where: { id: patientId }, data: { status: 'active' } });
  });
  afterAll(async () => {
    resetMessageFailureListeners();
    await disconnectDb();
  });

  it('enqueues one job per message with 4 attempts and exponential backoff from 1 minute (SC-005); twice is a no-op', async () => {
    expect(SEND_JOB_OPTIONS).toMatchObject({ attempts: 4, backoff: { type: 'exponential', delay: 60_000 } });
    expect(MAX_ATTEMPTS).toBe(4);
    const id = await queued();
    await enqueueMessage(id);
    const jobs = await messagesQueue().getJobs(['waiting', 'delayed', 'prioritized']);
    expect(jobs.filter((j) => j.id === id)).toHaveLength(1);
    expect((await messagesQueue().getJob(id))?.opts).toMatchObject({ jobId: id, attempts: 4, backoff: { type: 'exponential', delay: 60_000 } });
  });

  it('sends a queued message: sent, sent_at, the provider id, one attempt; a second run does nothing', async () => {
    const id = await queued();
    expect(await processMessage(id, NOW)).toBe('sent');
    const row = await rowOf(id);
    expect(row).toMatchObject({ status: 'sent', sent_at: NOW, provider_message_id: `mem-${id}`, attempts: 1, error_message: null });
    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0]).toMatchObject({ id, channel: 'whatsapp', recipient: '+966501234567', body: 'Hello Omar', language: 'en', whatsapp_template: null });

    expect(await processMessage(id, NOW)).toBe('noop');
    expect(sentMessages).toHaveLength(1);
    expect(await processMessage('00000000-0000-4000-8000-000000000000', NOW)).toBe('noop');
  });

  it('sends a WhatsApp message of a template with an approved name as that template, its parameters in order', async () => {
    const template = await prisma.messageTemplate.findFirstOrThrow({ where: { organization_id: ctx.organizationId, seed_key: 'general.whatsapp.en' } });
    await prisma.messageTemplate.update({ where: { id: template.id }, data: { whatsapp_template_name: 'general_message_v1' } });
    const id = await queued({ template_id: template.id, body: undefined, custom_message: 'See you soon' });
    expect(await processMessage(id, NOW)).toBe('sent');
    const row = await rowOf(id);
    expect(sentMessages[0].whatsapp_template).toEqual({ name: 'general_message_v1', parameters: row.template_params });
    expect(row.template_params).toEqual(template.variables.map((v) => (v === 'custom_message' ? 'See you soon' : v === 'patient_first_name' ? 'Omar' : v === 'clinic_name' ? 'Test Clinic' : '+966500000000')));
  });

  it('keeps the text it was rendered with when its template is edited after queueing (§21 #8)', async () => {
    const template = await prisma.messageTemplate.findFirstOrThrow({ where: { organization_id: ctx.organizationId, seed_key: 'general.whatsapp.en' } });
    const id = await queued({ template_id: template.id, body: undefined, custom_message: 'See you soon' });
    const rendered = (await rowOf(id)).body;
    expect(rendered).toContain('See you soon');
    await prisma.messageTemplate.update({ where: { id: template.id }, data: { body: 'Edited {{patient_first_name}}' } });
    expect(await processMessage(id, NOW)).toBe('sent');
    expect(sentMessages[0].body).toBe(rendered);
    expect((await rowOf(id)).body).toBe(rendered);
  });

  it('skips a message whose channel the patient opted out of after it was queued (§21 #7) — nothing is sent', async () => {
    const id = await queued();
    await prisma.marketingConsent.create({ data: { patient_id: patientId, whatsapp_opt_in: false } });
    expect(await processMessage(id, NOW)).toBe('skipped');
    expect(await rowOf(id)).toMatchObject({ status: 'skipped', error_message: 'message.skip.opted_out', attempts: 0, sent_at: null });
    expect(sentMessages).toHaveLength(0);
    expect(failures).toHaveLength(0);
  });

  it('skips a message whose patient became inactive', async () => {
    const id = await queued();
    await prisma.patient.update({ where: { id: patientId }, data: { status: 'deceased' } });
    expect(await processMessage(id, NOW)).toBe('skipped');
    expect(await rowOf(id)).toMatchObject({ status: 'skipped', error_message: 'message.skip.patient_inactive' });
    expect(sentMessages).toHaveLength(0);
  });

  it('fails an unusable recipient at once — one attempt, no provider call, no retry (§21 #2); tells the sender', async () => {
    const row = await insert({ recipient: '0501234', sent_by: receptionistId });
    expect(await processMessage(row.id, NOW)).toBe('failed');
    expect(await rowOf(row.id)).toMatchObject({ status: 'failed', failed_at: NOW, attempts: 1, error_message: 'message.fail.invalid_recipient' });
    expect(sentMessages).toHaveLength(0);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({
      message_id: row.id, organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: patientId, channel: 'sms', sent_by: receptionistId,
      error_message: 'message.fail.invalid_recipient', failed_at: NOW, patient: { id: patientId, name: 'Omar Saleh', patient_number: 'P-WRK-1' },
    });
  });

  it('retries a temporary error: attempts + 1, the error kept, rethrown; the next attempt sends', async () => {
    const id = await queued();
    failNext('whatsapp', 'temporary', 'WhatsApp 130429: rate limit hit');
    await expect(processMessage(id, NOW)).rejects.toBeInstanceOf(TemporaryChannelError);
    expect(await rowOf(id)).toMatchObject({ status: 'queued', attempts: 1, error_message: 'message.fail.provider: WhatsApp 130429: rate limit hit', failed_at: null });
    expect(await processMessage(id, NOW)).toBe('sent');
    expect(await rowOf(id)).toMatchObject({ status: 'sent', attempts: 2, error_message: null });
    expect(failures).toHaveLength(0);
  });

  it('fails after the 4th temporary failure — 4 attempts in all, the last error kept, the sender told once (§21 #3, SC-005)', async () => {
    const id = await queued();
    for (let i = 1; i <= 3; i += 1) {
      failNext('whatsapp', 'temporary', `timeout ${i}`);
      await expect(processMessage(id, NOW)).rejects.toBeInstanceOf(TemporaryChannelError);
      expect((await rowOf(id)).attempts).toBe(i);
    }
    failNext('whatsapp', 'temporary', 'timeout 4');
    await expect(processMessage(id, NOW)).rejects.toBeInstanceOf(UnrecoverableError);
    expect(await rowOf(id)).toMatchObject({ status: 'failed', attempts: 4, failed_at: NOW, error_message: 'message.fail.provider: timeout 4' });
    expect(failures.map((f) => f.message_id)).toEqual([id]);
    expect(await processMessage(id, NOW)).toBe('noop');
    expect(sentMessages).toHaveLength(0);
  });

  it('fails a permanent error at once (UnrecoverableError, one attempt) and tells the sender of a manual message', async () => {
    const id = await queued();
    failNext('whatsapp', 'permanent', 'WhatsApp 131026: Message undeliverable');
    await expect(processMessage(id, NOW)).rejects.toBeInstanceOf(UnrecoverableError);
    expect(await rowOf(id)).toMatchObject({ status: 'failed', attempts: 1, failed_at: NOW, error_message: 'message.fail.provider: WhatsApp 131026: Message undeliverable' });
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ message_id: id, sent_by: receptionistId, channel: 'whatsapp' });
  });

  it('never tells anyone about an automatic message that failed', async () => {
    const row = await insert({ trigger: 'appointment_reminder_24h', dedup_key: 'r24:test:2026-10-09', template_type: 'appointment_reminder' });
    failNext('sms', 'permanent', 'refused');
    await expect(processMessage(row.id, NOW)).rejects.toBeInstanceOf(UnrecoverableError);
    expect((await rowOf(row.id)).status).toBe('failed');
    expect(failures).toHaveLength(0);
  });

  it('fails a message whose channel is no longer set up (message.fail.channel_unavailable)', async () => {
    const id = await queued();
    const saved = env.WHATSAPP_PROVIDER;
    Object.assign(env as unknown as Record<string, string>, { WHATSAPP_PROVIDER: 'none' });
    try {
      await expect(processMessage(id, NOW)).rejects.toBeInstanceOf(UnrecoverableError);
    } finally {
      Object.assign(env as unknown as Record<string, string>, { WHATSAPP_PROVIDER: saved });
    }
    expect(await rowOf(id)).toMatchObject({ status: 'failed', attempts: 1, error_message: 'message.fail.channel_unavailable' });
  });

  it('re-enqueues on boot the messages still queued 5 minutes after they were created', async () => {
    await messagesQueue().obliterate({ force: true });
    const stale = await insert({ created_at: new Date(Date.now() - 10 * 60_000) });
    const fresh = await insert();
    expect(await recoverQueued()).toBeGreaterThanOrEqual(1);
    expect(await messagesQueue().getJob(stale.id)).toBeDefined();
    expect(await messagesQueue().getJob(fresh.id)).toBeUndefined();
  });

  describe('queueAutomatic (the scheduler, 023 Phases 6–7)', () => {
    let appointmentId: string;
    const base = () => ({
      organization_id: ctx.organizationId,
      patient_id: patientId,
      trigger: 'appointment_reminder_24h' as const,
      template_type: 'appointment_reminder' as const,
      channels: ['whatsapp', 'sms'] as ('whatsapp' | 'sms')[],
      related: { type: 'appointment' as const, id: appointmentId },
    });

    beforeAll(async () => {
      appointmentId = (
        await prisma.appointment.create({
          data: {
            branch_id: ctx.branchId, patient_id: patientId, provider_id: ctx.userId, created_by: ctx.userId, appointment_number: 'APT-WRK-1',
            date: new Date('2026-10-09T00:00:00.000Z'), start_time: '10:30', end_time: '11:00', duration: 30, status: 'scheduled',
          },
        })
      ).id;
    });

    it('creates one queued automatic message on the first usable channel, rendered with the template of the patient’s language; a second call is a duplicate', async () => {
      const result = await queueAutomatic({ ...base(), dedup_key: `r24:${patientId}:2026-10-09` }, NOW);
      expect(result).toMatchObject({ status: 'queued', channel: 'whatsapp' });
      const id = (result as { message_id: string }).message_id;
      const row = await rowOf(id);
      expect(row).toMatchObject({ status: 'queued', trigger: 'appointment_reminder_24h', sent_by: null, language: 'en', recipient: '+966501234567', related_entity_id: appointmentId });
      expect(row.body).toContain('Friday, 9 October 2026');
      expect(row.body).toContain('10:30 AM');
      expect(row.body).not.toContain('{{');
      expect(await messagesQueue().getJob(id)).toBeDefined();
      expect(await queueAutomatic({ ...base(), dedup_key: `r24:${patientId}:2026-10-09` }, NOW)).toEqual({ status: 'duplicate' });
    });

    it('falls back to the next channel when WhatsApp is opted out (§21 #1); every channel out → one skipped row with the reason', async () => {
      await prisma.marketingConsent.create({ data: { patient_id: patientId, whatsapp_opt_in: false } });
      expect(await queueAutomatic({ ...base(), dedup_key: 'test:fallback' }, NOW)).toMatchObject({ status: 'queued', channel: 'sms' });
      await prisma.marketingConsent.update({ where: { patient_id: patientId }, data: { sms_opt_in: false } });
      const skipped = await queueAutomatic({ ...base(), dedup_key: 'test:skipped' }, NOW);
      expect(skipped).toMatchObject({ status: 'skipped', reason: 'message.skip.opted_out' });
      expect(await rowOf((skipped as { message_id: string }).message_id)).toMatchObject({ status: 'skipped', error_message: 'message.skip.opted_out', recipient: '', body: '' });
      expect(await queueAutomatic({ ...base(), dedup_key: 'test:skipped' }, NOW)).toEqual({ status: 'duplicate' });
    });

    it('records no template, ignores an inactive patient and a server without any of the channels', async () => {
      expect(await queueAutomatic({ ...base(), template_type: 'report', dedup_key: 'test:no-template' }, NOW)).toMatchObject({ status: 'skipped', reason: 'message.skip.no_template' });
      await prisma.patient.update({ where: { id: patientId }, data: { status: 'inactive' } });
      expect(await queueAutomatic({ ...base(), dedup_key: 'test:inactive' }, NOW)).toEqual({ status: 'ignored', reason: 'patient_inactive' });
      await prisma.patient.update({ where: { id: patientId }, data: { status: 'active' } });
      const saved = { w: env.WHATSAPP_PROVIDER, s: env.SMS_PROVIDER };
      Object.assign(env as unknown as Record<string, string>, { WHATSAPP_PROVIDER: 'none', SMS_PROVIDER: 'none' });
      try {
        expect(await queueAutomatic({ ...base(), dedup_key: 'test:none' }, NOW)).toEqual({ status: 'ignored', reason: 'no_channel' });
      } finally {
        Object.assign(env as unknown as Record<string, string>, { WHATSAPP_PROVIDER: saved.w, SMS_PROVIDER: saved.s });
      }
      expect(await prisma.message.count({ where: { dedup_key: { in: ['test:inactive', 'test:none'] } } })).toBe(0);
    });
  });

  it('the started worker sends what is queued (end to end, as server.ts runs it)', async () => {
    await messagesQueue().obliterate({ force: true });
    await prisma.message.updateMany({ where: { status: 'queued' }, data: { status: 'skipped' } });
    resetChannels();
    await startMessageWorker();
    try {
      const id = await queued({ body: 'End to end' });
      const started = Date.now();
      for (;;) {
        if ((await rowOf(id)).status === 'sent') break;
        if (Date.now() - started > 8000) throw new Error('the worker did not send the message');
        await new Promise((r) => setTimeout(r, 100));
      }
      expect(sentMessages.map((m) => m.body)).toEqual(['End to end']);
    } finally {
      await closeMessages();
    }
  });
});
