import request from 'supertest';
import { createHmac } from 'crypto';
import app from '../../src/app';
import { env } from '../../src/config/env';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, useSharedWhatsAppNumber, type SeededContext } from '../setup/auth';
import { startAudit, expectNoAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { resetChannels, sentMessages } from '../../src/shared/channels';
import { processMessage } from '../../src/modules/message/message.queue';
import { incomingOf } from '../../src/modules/webhook/webhook.service';

/**
 * 024 T039 (MVP v1.19 §14 rule 20, research R16, FR-029, FR-031, SC-007, §21 Segmentation #12; contracts/endpoints.md
 * *Changed 023 routes* — webhook): a patient's own WhatsApp stop reply. A signed incoming message whose whole text is a
 * stop word (STOP / إيقاف / ايقاف, capitals, spaces and Arabic letter forms ignored), or the template's *Stop promotions*
 * button (quick reply or interactive), switches marketing consent off — method `patient_reply`, no user — for every
 * patient of the installation whose WhatsApp number is that number, or whose WhatsApp number is empty and whose phone is;
 * other flags kept, not audited (no user — the consent row is the trail). Other texts change nothing; status reports in
 * the same payload are still applied; an unsigned or wrongly signed payload is refused (401) with nothing changed; a
 * queued campaign message of that patient is skipped at sending.
 */

const SECRET = 'test-app-secret';
const URL = '/api/v1/webhooks/whatsapp';
const NUMBER = '966500001111';
const E164 = `+${NUMBER}`;
const TS = 1_900_000_000;

type Env = Record<string, string | undefined>;

describe('WhatsApp stop replies (US7)', () => {
  let ctx: SeededContext;
  let saved: Env;
  /** WhatsApp number = the number (marketing on, SMS off). */
  let byWhatsApp: string;
  /** No WhatsApp number, phone = the number (marketing on). */
  let byPhone: string;
  /** Empty-string WhatsApp number, phone = the number (marketing on). */
  let byPhoneBlank: string;
  /** Phone = the number but another WhatsApp number (marketing on) — not this patient's WhatsApp. */
  let otherWhatsApp: string;
  /** WhatsApp number = the number, nothing recorded (marketing off by default). */
  let noRecord: string;
  /** Another organisation's patient with the same WhatsApp number (one sender number per installation). */
  let foreign: string;
  let staffId: string;
  let n = 0;

  const setEnv = (values: Env) => Object.assign(env as unknown as Env, values);
  const sign = (raw: string, secret = SECRET) => `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
  const post = (payload: unknown, signature?: string | null) => {
    const raw = typeof payload === 'string' ? payload : JSON.stringify(payload);
    const req = request(app).post(URL).set('Content-Type', 'application/json');
    if (signature !== null) req.set('X-Hub-Signature-256', signature ?? sign(raw));
    return req.send(raw);
  };

  const incoming = (message: Record<string, unknown>, from = NUMBER) => {
    n += 1;
    return { from, id: `wamid.IN${n}`, timestamp: String(TS), ...message };
  };
  const text = (body: string, from = NUMBER) => incoming({ type: 'text', text: { body } }, from);
  const button = (payload: string, label = payload) => incoming({ type: 'button', button: { payload, text: label } });
  const interactive = (id: string, title: string) => incoming({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title } } });
  const payloadOf = (messages: unknown[], statuses: unknown[] = []) => ({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'WABA-1',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp', metadata: { phone_number_id: '1' }, contacts: [{ profile: { name: 'Patient' }, wa_id: NUMBER }],
              ...(messages.length ? { messages } : {}), ...(statuses.length ? { statuses } : {}),
            },
          },
        ],
      },
    ],
  });

  const consentOf = (patient_id: string) => prisma.marketingConsent.findUnique({ where: { patient_id } });

  const newPatient = async (branch_id: string, data: { phone: string; phone_normalized: string | null; whatsapp_number?: string | null; whatsapp_normalized?: string | null }) => {
    n += 1;
    return (
      await prisma.patient.create({
        data: { branch_id, patient_number: `P-STOP-${n}`, first_name: 'Huda', last_name: 'Nasser', gender: 'female', date_of_birth: new Date('1992-03-01'), ...data },
      })
    ).id;
  };

  const CHANGED_AT = new Date('2026-09-01T08:00:00.000Z');

  /** Marketing on (given by phone, by a staff member) for every matching patient — SMS off for the first one. */
  const resetConsents = async () => {
    await prisma.marketingConsent.deleteMany({});
    for (const patient_id of [byWhatsApp, byPhone, byPhoneBlank, otherWhatsApp, foreign]) {
      // C1-08: a row's recorder must belong to the row's own clinic (parent-tenant guard), so the other clinic's patient has no recorder of this clinic's staff.
      const by = patient_id === foreign ? null : staffId;
      await prisma.marketingConsent.create({
        data: {
          patient_id, marketing_opt_in: true, sms_opt_in: patient_id !== byWhatsApp, marketing_method: 'phone', marketing_changed_at: CHANGED_AT,
          marketing_changed_by: by, consent_date: CHANGED_AT, updated_by: by,
        },
      });
    }
  };

  const expectOptedOut = async (patient_id: string, since: number) => {
    const row = await consentOf(patient_id);
    expect(row).toMatchObject({ marketing_opt_in: false, marketing_method: 'patient_reply', marketing_changed_by: null, updated_by: null });
    expect(row!.marketing_changed_at!.getTime()).toBeGreaterThanOrEqual(since - 1000);
    expect(row!.consent_date.getTime()).toBeGreaterThanOrEqual(since - 1000);
  };
  const expectUnchanged = async (patient_id: string) =>
    expect(await consentOf(patient_id)).toMatchObject({ marketing_opt_in: true, marketing_method: 'phone', marketing_changed_at: CHANGED_AT, marketing_changed_by: patient_id === foreign ? null : staffId });

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    staffId = ctx.userId;
    // 027 (D-1): the shared platform number belongs to the organisations on it; a stop on it is for the clinic whose message was replied to, else every clinic that messaged the phone in the last 30 days (E1, D8).
    await useSharedWhatsAppNumber(ctx.organizationId);
    byWhatsApp = await newPatient(ctx.branchId, { phone: '+966500009999', phone_normalized: '+966500009999', whatsapp_number: E164, whatsapp_normalized: E164 });
    byPhone = await newPatient(ctx.branchId, { phone: '0500001111', phone_normalized: E164 });
    byPhoneBlank = await newPatient(ctx.branchId, { phone: '0500001111', phone_normalized: E164, whatsapp_number: '' });
    otherWhatsApp = await newPatient(ctx.branchId, { phone: '0500001111', phone_normalized: E164, whatsapp_number: '+966500002222', whatsapp_normalized: '+966500002222' });
    noRecord = await newPatient(ctx.branchId, { phone: '+966500008888', phone_normalized: '+966500008888', whatsapp_number: E164, whatsapp_normalized: E164 });
    const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other Clinic', email: 'other@test.clinic', phone: '+966500000077' } });
    const otherBranch = await prisma.branch.create({ data: { organization_id: other.id, name: 'Other', code: 'OTH' } });
    await prisma.message.create({
      data: {
        branch_id: ctx.branchId, patient_id: byWhatsApp, template_type: 'general', channel: 'whatsapp', recipient: E164, body: 'Hi', status: 'sent',
        sent_at: new Date('2030-03-17T10:00:00Z'), attempts: 1, provider_message_id: 'wamid.LAST',
      },
    });
    foreign = await newPatient(otherBranch.id, { phone: '+966500007777', phone_normalized: '+966500007777', whatsapp_number: E164, whatsapp_normalized: E164 });

    const target = env as unknown as Env;
    saved = { WHATSAPP_PROVIDER: target.WHATSAPP_PROVIDER, WHATSAPP_APP_SECRET: target.WHATSAPP_APP_SECRET };
    setEnv({ WHATSAPP_PROVIDER: 'meta', WHATSAPP_APP_SECRET: SECRET });
  });
  beforeEach(resetConsents);
  afterAll(async () => {
    setEnv(saved);
    await disconnectDb();
  });

  it('a "STOP" text switches marketing off for every patient on that WhatsApp number (else phone) of the organisation that last messaged the phone', async () => {
    const since = Date.now();
    const res = await post(payloadOf([text('STOP')]));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'success', data: { processed: 0, opted_out: 3 } });
    for (const id of [byWhatsApp, byPhone, byPhoneBlank]) await expectOptedOut(id, since);
    // 027 (D-1): another organisation's patient with the same number is not reached.
    await expectUnchanged(foreign);
    // Other flags kept (SMS stays off for the first patient, the others' stay on).
    expect(await consentOf(byWhatsApp)).toMatchObject({ sms_opt_in: false, whatsapp_opt_in: true, email_opt_in: true });
    expect(await consentOf(byPhone)).toMatchObject({ sms_opt_in: true, whatsapp_opt_in: true });
    // A patient whose WhatsApp number is another one is not reached by this number; nothing is recorded for one without a record.
    await expectUnchanged(otherWhatsApp);
    expect(await consentOf(noRecord)).toBeNull();
  });

  it.each([' stop ', 'Stop', 'إيقاف', 'ايقاف', ' إيقاف\n'])('the text %j stops too', async (body) => {
    const res = await post(payloadOf([text(body)]));
    expect(res.body.data).toEqual({ processed: 0, opted_out: 3 });
    expect((await consentOf(byPhone))!.marketing_method).toBe('patient_reply');
  });

  it('the Stop promotions quick-reply button of the template stops', async () => {
    const res = await post(payloadOf([button('Stop promotions')]));
    expect(res.body.data).toEqual({ processed: 0, opted_out: 3 });
    await expectOptedOut(byWhatsApp, Date.now() - 5000);
  });

  it('an interactive button reply stops', async () => {
    const res = await post(payloadOf([interactive('STOP', 'Stop promotions')]));
    expect(res.body.data).toEqual({ processed: 0, opted_out: 3 });
    await expectOptedOut(byPhone, Date.now() - 5000);
  });

  it('"cancel my appointment", "stop it", "please stop" and another button change nothing', async () => {
    const res = await post(payloadOf([text('cancel my appointment'), text('stop it'), text('please stop'), button('Confirm'), interactive('YES', 'Yes')]));
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ processed: 0, opted_out: 0 });
    for (const id of [byWhatsApp, byPhone, byPhoneBlank, otherWhatsApp, foreign]) await expectUnchanged(id);
  });

  it('a stop from a number nobody has changes nothing; a second stop finds nobody left to switch off', async () => {
    expect((await post(payloadOf([text('STOP', '966511112222')]))).body.data).toEqual({ processed: 0, opted_out: 0 });
    await expectUnchanged(byWhatsApp);
    expect((await post(payloadOf([text('STOP')]))).body.data.opted_out).toBe(3);
    const first = (await consentOf(byWhatsApp))!.marketing_changed_at;
    expect((await post(payloadOf([text('STOP')]))).body.data.opted_out).toBe(0);
    expect((await consentOf(byWhatsApp))!.marketing_changed_at).toEqual(first);
  });

  it('applies status reports of the same payload as well', async () => {
    const message = await prisma.message.create({
      data: {
        branch_id: ctx.branchId, patient_id: byWhatsApp, template_type: 'general', channel: 'whatsapp', recipient: E164, body: 'Hi', status: 'sent',
        sent_at: new Date('2030-03-17T17:00:00Z'), attempts: 1, provider_message_id: 'wamid.STATUS1',
      },
    });
    const res = await post(payloadOf([text('STOP')], [{ id: 'wamid.STATUS1', status: 'delivered', timestamp: String(TS), recipient_id: NUMBER }]));
    expect(res.body.data).toEqual({ processed: 1, opted_out: 3 });
    expect((await prisma.message.findUniqueOrThrow({ where: { id: message.id } })).status).toBe('delivered');
  });

  it('refuses an unsigned or wrongly signed stop (401) and changes nothing', async () => {
    const raw = JSON.stringify(payloadOf([text('STOP')]));
    for (const signature of [null, sign(raw, 'another-secret'), sign(`${raw} `)]) {
      const res = await post(raw, signature);
      expect(res.status).toBe(401);
      expect(res.body.message).toBe(msg('webhook.invalid_signature'));
    }
    for (const id of [byWhatsApp, byPhone, byPhoneBlank, foreign]) await expectUnchanged(id);
  });

  it('records no audit entry (no user — the consent row is the trail)', async () => {
    expect((await post(payloadOf([text('STOP')]))).body.data.opted_out).toBe(3);
    expect(await expectNoAudit({ entity_type: 'marketing_consent' })).toBe(0);
  });

  it('a queued campaign message of that patient is then skipped at sending (SC-007)', async () => {
    resetChannels();
    const segment = await prisma.savedSegment.create({ data: { organization_id: ctx.organizationId, name: 'Everyone', filters: { logic: 'AND', conditions: [] }, created_by: ctx.userId } });
    const campaign = await prisma.campaign.create({
      data: {
        organization_id: ctx.organizationId, segment_id: segment.id, name: 'Autumn offer', filters: { logic: 'AND', conditions: [] }, channel: 'sms',
        content: { en: { template_id: null, template_name: null, subject: null, body: 'Offer', variables: [], whatsapp_template_name: null, custom_message: null } },
        status: 'sending', scheduled_at: new Date(), created_by: ctx.userId,
      },
    });
    const queued = await prisma.message.create({
      data: {
        branch_id: ctx.branchId, patient_id: byPhone, template_type: 'marketing', channel: 'sms', recipient: E164, status: 'queued',
        body: 'Offer\n\nTo stop our offers, call +966112345678.', language: 'en', sent_by: ctx.userId, campaign_id: campaign.id,
      },
    });
    expect((await post(payloadOf([text('إيقاف')]))).body.data.opted_out).toBe(3);
    expect(await processMessage(queued.id)).toBe('skipped');
    expect(await prisma.message.findUniqueOrThrow({ where: { id: queued.id } })).toMatchObject({ status: 'skipped', error_message: 'message.skip.marketing_opted_out' });
    expect(sentMessages).toHaveLength(0);
  });

  describe('incomingOf (the rules on their own)', () => {
    it('reads text, button and interactive replies with their sender; skips other types and malformed items', () => {
      const payload = payloadOf([
        text('STOP'),
        button('Stop promotions', 'Stop promotions'),
        interactive('stop_promotions', 'Stop promotions'),
        incoming({ type: 'image', image: { id: 'x' } }),
        incoming({ type: 'text' }),
        { type: 'text', text: { body: 'STOP' } },
        'junk',
      ]);
      expect(incomingOf(payload)).toEqual([
        { from: E164, type: 'text', values: ['STOP'], contextId: null },
        { from: E164, type: 'button', values: ['Stop promotions', 'Stop promotions'], contextId: null },
        { from: E164, type: 'interactive', values: ['stop_promotions', 'Stop promotions'], contextId: null },
      ]);
      expect(incomingOf(null)).toEqual([]);
      expect(incomingOf({ entry: [{ changes: [{ value: { messages: [text('STOP', 'not-a-number')] } }] }] })).toEqual([]);
      expect(incomingOf({ entry: [{ changes: [{ value: { messages: [text('STOP', '+966 50 000 1111')] } }] }] })).toEqual([{ from: E164, type: 'text', values: ['STOP'], contextId: null }]);
    });
  });
});
