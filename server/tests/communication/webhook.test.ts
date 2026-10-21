import request from 'supertest';
import { createHmac } from 'crypto';
import app from '../../src/app';
import { env } from '../../src/config/env';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, useSharedWhatsAppNumber, type SeededContext } from '../setup/auth';
import { startAudit, expectNoAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { reportsOf } from '../../src/modules/webhook/webhook.service';
import { signatureMatches, signatureOf } from '../../src/modules/webhook/webhook.validator';

/**
 * 023 US8 T038 (MVP v1.18 §13 rule 22, FR-034, §21 Communication #12, research R13): the WhatsApp Cloud API webhook — the
 * verification handshake (the challenge echoed as plain text when the verify token matches, 403 otherwise); signed status
 * reports (HMAC-SHA256 of the raw body) moving a message sent → delivered → read with the provider's times, never
 * backwards (read before delivered: the later delivered is ignored), failed with the provider's reason (its sender told);
 * a missing or wrong signature refused (401) with nothing changed; ids that are not ours ignored; nothing at all (404)
 * unless the WhatsApp provider is Meta's. Reports are not audited.
 * 024 (research R16): the answer also counts `opted_out` — patients a stop reply switched off (none here; the stop
 * replies are tested in tests/segmentation/stop-replies.test.ts).
 */

const SECRET = 'test-app-secret';
const VERIFY_TOKEN = 'verify-me';
const URL = '/api/v1/webhooks/whatsapp';
const TS = 1_900_000_000; // 2030-03-17T17:46:40Z

type Env = Record<string, string | undefined>;

describe('WhatsApp delivery receipts webhook', () => {
  let ctx: SeededContext;
  let patientId: string;
  let senderId: string;
  let saved: Env;
  let n = 0;

  const setEnv = (values: Env) => Object.assign(env as unknown as Env, values);

  const sign = (raw: string, secret = SECRET) => `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;

  /** Posts `payload` as the exact bytes signed (or with the given / no signature). */
  const post = (payload: unknown, signature?: string | null) => {
    const raw = typeof payload === 'string' ? payload : JSON.stringify(payload);
    const req = request(app).post(URL).set('Content-Type', 'application/json');
    if (signature !== null) req.set('X-Hub-Signature-256', signature ?? sign(raw));
    return req.send(raw);
  };

  const statusOf = (id: string, status: string, extra: Record<string, unknown> = {}) => ({
    id, status, timestamp: String(TS), recipient_id: '966500001000', ...extra,
  });
  const report = (...statuses: Record<string, unknown>[]) => ({
    object: 'whatsapp_business_account',
    entry: [{ id: 'WABA-1', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: '1' }, statuses } }] }],
  });

  /** A WhatsApp message the provider accepted (`sent`, with its `wamid`). */
  const sentMessage = async (over: Record<string, unknown> = {}) => {
    n += 1;
    return prisma.message.create({
      data: {
        branch_id: ctx.branchId, patient_id: patientId, template_type: 'general', channel: 'whatsapp', recipient: '+966500001000', body: 'Hi',
        status: 'sent', sent_at: new Date('2030-03-17T17:00:00Z'), attempts: 1, provider_message_id: `wamid.TEST${n}`, ...over,
      },
    });
  };
  const rowOf = (id: string) => prisma.message.findUniqueOrThrow({ where: { id } });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    // 027: receipts on the platform's shared number belong to the organisations on it.
    await useSharedWhatsAppNumber(ctx.organizationId);
    await startAudit();
    senderId = (await createUserWithRoles(app, ctx, ['receptionist'])).userId;
    patientId = (
      await prisma.patient.create({
        data: {
          branch_id: ctx.branchId, patient_number: 'P-WH-1', first_name: 'Huda', last_name: 'Nasser', phone: '0500001000', gender: 'female',
          date_of_birth: new Date('1992-03-01'),
        },
      })
    ).id;
    const target = env as unknown as Env;
    saved = { WHATSAPP_PROVIDER: target.WHATSAPP_PROVIDER, WHATSAPP_APP_SECRET: target.WHATSAPP_APP_SECRET, WHATSAPP_VERIFY_TOKEN: target.WHATSAPP_VERIFY_TOKEN };
    setEnv({ WHATSAPP_PROVIDER: 'meta', WHATSAPP_APP_SECRET: SECRET, WHATSAPP_VERIFY_TOKEN: VERIFY_TOKEN });
  });
  afterAll(async () => {
    setEnv(saved);
    await disconnectDb();
  });

  describe('verification handshake (GET)', () => {
    it('echoes the challenge as plain text when the verify token matches', async () => {
      const res = await request(app).get(URL).query({ 'hub.mode': 'subscribe', 'hub.verify_token': VERIFY_TOKEN, 'hub.challenge': '1158201444' });
      expect(res.status).toBe(200);
      expect(res.text).toBe('1158201444');
      expect(res.headers['content-type']).toMatch(/^text\/plain/);
      expect(res.headers['x-content-type-options']).toBe('nosniff');
    });

    it('refuses a wrong or missing token, another mode, or no challenge (403)', async () => {
      for (const query of [
        { 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong', 'hub.challenge': '1' },
        { 'hub.mode': 'subscribe', 'hub.challenge': '1' },
        { 'hub.mode': 'unsubscribe', 'hub.verify_token': VERIFY_TOKEN, 'hub.challenge': '1' },
        { 'hub.mode': 'subscribe', 'hub.verify_token': VERIFY_TOKEN },
      ]) {
        const res = await request(app).get(URL).query(query);
        expect(res.status).toBe(403);
        expect(res.body).toMatchObject({ status: 'error', message: msg('webhook.verification_failed') });
      }
    });
  });

  describe('status reports (POST)', () => {
    it('moves a sent message to delivered then read, with the provider’s times', async () => {
      const message = await sentMessage();
      const delivered = await post(report(statusOf(message.provider_message_id!, 'delivered')));
      expect(delivered.status).toBe(200);
      expect(delivered.body).toMatchObject({ status: 'success', data: { processed: 1 } });
      expect(await rowOf(message.id)).toMatchObject({ status: 'delivered', delivered_at: new Date(TS * 1000), read_at: null });

      const read = await post(report(statusOf(message.provider_message_id!, 'read', { timestamp: String(TS + 60) })));
      expect(read.body.data).toEqual({ processed: 1, opted_out: 0 });
      expect(await rowOf(message.id)).toMatchObject({ status: 'read', delivered_at: new Date(TS * 1000), read_at: new Date((TS + 60) * 1000) });
    });

    it('never goes backwards: read before delivered → read, the later delivered ignored (§21 Communication #12)', async () => {
      const message = await sentMessage();
      expect((await post(report(statusOf(message.provider_message_id!, 'read')))).body.data).toEqual({ processed: 1, opted_out: 0 });
      const late = await post(report(statusOf(message.provider_message_id!, 'delivered')));
      expect(late.status).toBe(200);
      expect(late.body.data).toEqual({ processed: 0, opted_out: 0 });
      expect(await rowOf(message.id)).toMatchObject({ status: 'read', delivered_at: null, read_at: new Date(TS * 1000) });
      // A repeated report and a `sent` report change nothing either; a failure after the read is ignored.
      expect((await post(report(statusOf(message.provider_message_id!, 'read'), statusOf(message.provider_message_id!, 'sent')))).body.data).toEqual({ processed: 0, opted_out: 0 });
      expect((await post(report(statusOf(message.provider_message_id!, 'failed')))).body.data).toEqual({ processed: 0, opted_out: 0 });
      expect((await rowOf(message.id)).status).toBe('read');
    });

    it('applies several reports of one payload in order', async () => {
      const message = await sentMessage();
      const res = await post(report(statusOf(message.provider_message_id!, 'delivered'), statusOf(message.provider_message_id!, 'read', { timestamp: String(TS + 5) })));
      expect(res.body.data).toEqual({ processed: 2, opted_out: 0 });
      expect(await rowOf(message.id)).toMatchObject({ status: 'read', delivered_at: new Date(TS * 1000), read_at: new Date((TS + 5) * 1000) });
    });

    it('fails a sent or delivered message with the provider’s reason, and tells the sender of a manual one', async () => {
      const manual = await sentMessage({ sent_by: senderId });
      const res = await post(report(statusOf(manual.provider_message_id!, 'failed', { errors: [{ code: 131026, title: 'Message undeliverable', message: 'Message undeliverable' }] })));
      expect(res.body.data).toEqual({ processed: 1, opted_out: 0 });
      expect(await rowOf(manual.id)).toMatchObject({
        status: 'failed', failed_at: new Date(TS * 1000), error_message: 'message.fail.provider: WhatsApp 131026: Message undeliverable',
      });
      const notifications = await prisma.notification.findMany({ where: { user_id: senderId } });
      expect(notifications).toHaveLength(1);
      expect(notifications[0]).toMatchObject({ type: 'alert', event_key: `message-failed:${manual.id}`, action_url: `/patients/${patientId}?tab=messages` });

      const automatic = await sentMessage({ status: 'delivered', delivered_at: new Date(TS * 1000), trigger: 'appointment_reminder_24h', template_type: 'appointment_reminder' });
      expect((await post(report(statusOf(automatic.provider_message_id!, 'failed')))).body.data).toEqual({ processed: 1, opted_out: 0 });
      expect(await rowOf(automatic.id)).toMatchObject({ status: 'failed', error_message: 'message.fail.provider: WhatsApp' });
      expect(await prisma.notification.count()).toBe(1);
    });

    it('fails a campaign message without telling its creator (one summary per campaign — §14 rule 17, audit A9-1)', async () => {
      const filters = { logic: 'AND', conditions: [{ field: 'tags', operator: 'contains', value: 'x' }] };
      const segment = await prisma.savedSegment.create({ data: { organization_id: ctx.organizationId, name: 'Webhook S', filters, created_by: senderId } });
      const part = { template_id: null, template_name: null, subject: null, body: 'x', variables: [], whatsapp_template_name: null, custom_message: null };
      const campaign = await prisma.campaign.create({
        data: {
          organization_id: ctx.organizationId, segment_id: segment.id, name: 'Webhook C', filters, channel: 'whatsapp', content: { ar: part, en: part },
          status: 'sending', scheduled_at: new Date(), started_at: new Date(), created_by: senderId,
        },
      });
      const before = await prisma.notification.count({ where: { user_id: senderId } });
      const message = await sentMessage({ sent_by: senderId, campaign_id: campaign.id, template_type: 'marketing' });
      expect((await post(report(statusOf(message.provider_message_id!, 'failed')))).body.data).toEqual({ processed: 1, opted_out: 0 });
      expect(await rowOf(message.id)).toMatchObject({ status: 'failed' });
      expect(await prisma.notification.count({ where: { user_id: senderId } })).toBe(before);
    });

    it('refuses a missing or wrong signature (401) and changes nothing', async () => {
      const message = await sentMessage();
      const payload = report(statusOf(message.provider_message_id!, 'delivered'));
      const raw = JSON.stringify(payload);
      for (const signature of [null, sign(raw, 'another-secret'), sign(`${raw} `), 'sha256=', 'sha256=zz', sign(raw).replace('sha256=', 'sha1=')]) {
        const res = await post(raw, signature);
        expect(res.status).toBe(401);
        expect(res.body).toMatchObject({ status: 'error', message: msg('webhook.invalid_signature') });
      }
      expect(await rowOf(message.id)).toMatchObject({ status: 'sent', delivered_at: null });
    });

    it('ignores ids that are not ours and parts of the payload that are not status reports', async () => {
      const sms = await sentMessage({ channel: 'sms', provider_message_id: 'wamid.SHARED' });
      const res = await post({
        object: 'whatsapp_business_account',
        entry: [
          { changes: [{ value: { messages: [{ id: 'wamid.INCOMING', type: 'text' }] } }] },
          { changes: [{ value: { statuses: [statusOf('wamid.UNKNOWN', 'delivered'), statusOf('wamid.SHARED', 'delivered'), { id: 'x', status: 'deleted' }, 'junk'] } }] },
        ],
      });
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({ processed: 0, opted_out: 0 });
      expect((await rowOf(sms.id)).status).toBe('sent');
      expect((await post({ entry: 'nope' })).body.data).toEqual({ processed: 0, opted_out: 0 });
    });

    it('refuses a signed body that is not a JSON object (400)', async () => {
      for (const raw of ['not json', '[1,2]', 'null']) {
        const res = await post(raw);
        expect(res.status).toBe(400);
        expect(res.body.message).toBe(msg('webhook.invalid_payload'));
      }
    });

    it('records no audit entry for a report (the message row is the trail)', async () => {
      const message = await sentMessage();
      await post(report(statusOf(message.provider_message_id!, 'delivered')));
      expect(await expectNoAudit({ entity_id: message.id })).toBe(0);
    });
  });

  it('answers 404 unless the WhatsApp provider is Meta’s', async () => {
    setEnv({ WHATSAPP_PROVIDER: 'log' });
    try {
      const get = await request(app).get(URL).query({ 'hub.mode': 'subscribe', 'hub.verify_token': VERIFY_TOKEN, 'hub.challenge': '1' });
      expect(get.status).toBe(404);
      expect(get.body.message).toBe(msg('errors.route_not_found'));
      const message = await sentMessage();
      const res = await post(report(statusOf(message.provider_message_id!, 'delivered')));
      expect(res.status).toBe(404);
      expect((await rowOf(message.id)).status).toBe('sent');
    } finally {
      setEnv({ WHATSAPP_PROVIDER: 'meta' });
    }
  });

  describe('the rules on their own', () => {
    it('compares signatures in constant time without throwing on another length; no secret matches nothing', () => {
      const raw = Buffer.from('{"a":1}');
      expect(signatureMatches(raw, signatureOf(raw, SECRET), SECRET)).toBe(true);
      expect(signatureMatches(raw, signatureOf(raw, SECRET).toUpperCase().replace('SHA256=', 'sha256='), SECRET)).toBe(true);
      expect(signatureMatches(raw, 'sha256=abc', SECRET)).toBe(false);
      expect(signatureMatches(raw, undefined, SECRET)).toBe(false);
      expect(signatureMatches(raw, signatureOf(raw, SECRET), undefined)).toBe(false);
    });

    it('reads the status reports of a payload, with their time and a failure’s reason', () => {
      expect(reportsOf(report(statusOf('wamid.1', 'failed', { errors: [{ code: 131049, title: 'Not delivered' }] }), statusOf('wamid.2', 'read', { timestamp: 'later' })))).toEqual([
        { id: 'wamid.1', status: 'failed', at: new Date(TS * 1000), error: 'WhatsApp 131049: Not delivered' },
        { id: 'wamid.2', status: 'read', at: null, error: null },
      ]);
      expect(reportsOf(null)).toEqual([]);
      expect(reportsOf({ entry: [{ changes: [{ value: { statuses: [{ id: 'x'.repeat(129), status: 'read' }] } }] }] })).toEqual([]);
    });
  });
});
