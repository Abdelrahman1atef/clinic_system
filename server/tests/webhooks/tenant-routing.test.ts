import request from 'supertest';
import i18next from '../../src/config/i18n';
import { createHmac } from 'crypto';
import app from '../../src/app';
import * as channelDriver from '../../src/modules/channel/channel.driver';
import { env } from '../../src/config/env';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin } from '../setup/auth';

/**
 * 027 T018 (research R6, defects D-1 and D-2, MVP v1.22 §13 rules 21–22, §25 P23): the WhatsApp webhook is routed per
 * organisation. A STOP reply and a delivery receipt only ever touch the organisation the entry belongs to — the one that
 * owns the receiving number — even when another organisation holds a patient with the same phone or a message with
 * the same provider id.
 */
const SECRET = 'test-app-secret';
const URL = '/api/v1/webhooks/whatsapp';
const PHONE = '966500001111';
const E164 = `+${PHONE}`;
const TS = 1_900_000_000;

type Env = Record<string, string | undefined>;

describe('webhook routing per organisation (D-1, D-2)', () => {
  let saved: Env;
  let orgA: string;
  let orgB: string;
  let patientA: string;
  let patientB: string;
  let messageA: string;
  let messageB: string;
  let n = 0;

  const setEnv = (values: Env) => Object.assign(env as unknown as Env, values);
  const sign = (raw: string) => `sha256=${createHmac('sha256', SECRET).update(raw).digest('hex')}`;
  const post = (payload: unknown) => {
    const raw = JSON.stringify(payload);
    return request(app).post(URL).set('Content-Type', 'application/json').set('X-Hub-Signature-256', sign(raw)).send(raw);
  };
  const entryFor = (phoneNumberId: string, parts: { messages?: unknown[]; statuses?: unknown[] }) => ({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'WABA',
        changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: phoneNumberId }, ...parts } }],
      },
    ],
  });
  const stop = (contextId?: string) => ({
    from: PHONE, id: `wamid.IN${++n}`, timestamp: String(TS), type: 'text', text: { body: 'STOP' }, ...(contextId ? { context: { from: '966500000000', id: contextId } } : {}),
  });
  const delivered = (id: string) => ({ id, status: 'delivered', timestamp: String(TS), recipient_id: PHONE });

  const patientIn = async (branch_id: string, tag: string) =>
    (
      await prisma.patient.create({
        data: {
          branch_id, patient_number: `P-${tag}`, first_name: 'Huda', last_name: tag, gender: 'female', date_of_birth: new Date('1992-03-01'),
          phone: '0500001111', phone_normalized: E164, whatsapp_number: E164, whatsapp_normalized: E164,
        },
      })
    ).id;
  const consentOn = (patient_id: string) => prisma.marketingConsent.create({ data: { patient_id, marketing_opt_in: true } });
  const messageTo = async (branch_id: string, patient_id: string, wamid: string, status: 'sent' | 'delivered' = 'sent') =>
    (
      await prisma.message.create({
        data: {
          branch_id, patient_id, template_type: 'general', channel: 'whatsapp', recipient: E164, body: 'Hi', status,
          sent_at: new Date('2030-03-17T17:00:00Z'), attempts: 1, provider_message_id: wamid,
        },
      })
    ).id;
  const connect = (organization_id: string, phoneNumberId: string) =>
    prisma.tenantChannelSetting.upsert({
      where: { organization_id_channel: { organization_id, channel: 'whatsapp' } },
      update: { status: 'connected', whatsapp_phone_number_id: phoneNumberId },
      create: { organization_id, channel: 'whatsapp', provider: 'meta', status: 'connected', whatsapp_phone_number_id: phoneNumberId },
    });
  const marketingOf = async (patient_id: string) => (await prisma.marketingConsent.findUniqueOrThrow({ where: { patient_id } })).marketing_opt_in;
  const statusOf = async (id: string) => (await prisma.message.findUniqueOrThrow({ where: { id } })).status;

  beforeEach(async () => {
    await resetDb();
    const a = await seedOrgBranchAdmin();
    orgA = a.organizationId;
    const b = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Clinic B' } });
    orgB = b.id;
    const branchB = await prisma.branch.create({ data: { organization_id: orgB, name: 'B main', code: 'BMAIN', is_main: true } });
    patientA = await patientIn(a.branchId, 'A');
    patientB = await patientIn(branchB.id, 'B');
    await consentOn(patientA);
    await consentOn(patientB);
    messageA = await messageTo(a.branchId, patientA, 'wamid.A1');
    messageB = await messageTo(branchB.id, patientB, 'wamid.B1');
    await connect(orgA, 'PNID-A');
    await connect(orgB, 'PNID-B');
    saved = { WHATSAPP_PROVIDER: env.WHATSAPP_PROVIDER, WHATSAPP_APP_SECRET: env.WHATSAPP_APP_SECRET };
    setEnv({ WHATSAPP_PROVIDER: 'meta', WHATSAPP_APP_SECRET: SECRET });
  });
  afterEach(() => {
    setEnv(saved);
    jest.restoreAllMocks();
  });
  afterAll(disconnectDb);

  it('D-1: a STOP sent to A\'s number opts out only A\'s patient, though B has a patient with the same phone', async () => {
    const res = await post(entryFor('PNID-A', { messages: [stop()] }));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ opted_out: 1 });
    expect(await marketingOf(patientA)).toBe(false);
    expect(await marketingOf(patientB)).toBe(true);
  });

  // The fixtures' connected rows hold no credentials, so WhatsApp counts as unavailable to the message module - the confirmation tests say it is set up.
  const whatsappAvailable = () => jest.spyOn(channelDriver, 'isChannelAvailable').mockResolvedValue(true);

  // E1 (decision D7): each patient a STOP switches off gets one confirmation text; a repeated STOP switches nobody off and sends nothing more.
  it('confirms the opt-out once, in the patient\'s language, and a repeated STOP sends no second confirmation', async () => {
    whatsappAvailable();
    const confirmations = () => prisma.message.findMany({ where: { patient_id: patientA, dedup_key: { startsWith: 'optout-confirm:' } } });
    await post(entryFor('PNID-A', { messages: [stop()] }));
    const [first] = await confirmations();
    expect(first).toMatchObject({ channel: 'whatsapp', recipient: E164, status: 'queued', trigger: null, sent_by: null, template_type: 'general' });
    // One clinic was reached: the text names it (the patient's language is Arabic; the clinic's Arabic name when it has one).
    const clinic = await prisma.organization.findUniqueOrThrow({ where: { id: orgA } });
    expect(first.body).toBe(i18next.getFixedT('ar')('campaign.opt_out_confirmed_clinic', { clinic: clinic.name_ar || clinic.name, interpolation: { escapeValue: false } }));
    await post(entryFor('PNID-A', { messages: [stop()] }));
    expect(await confirmations()).toHaveLength(1);
    // The other clinic\'s patient was not switched off and hears nothing.
    expect(await prisma.message.count({ where: { patient_id: patientB, dedup_key: { startsWith: 'optout-confirm:' } } })).toBe(0);
  });

  it('two patients of the same clinic on one phone are both opted out and hear one confirmation between them', async () => {
    whatsappAvailable();
    const sibling = await patientIn((await prisma.patient.findUniqueOrThrow({ where: { id: patientA } })).branch_id, 'A2');
    await consentOn(sibling);
    const res = await post(entryFor('PNID-A', { messages: [stop()] }));
    expect(res.body.data).toMatchObject({ opted_out: 2 });
    expect(await prisma.message.count({ where: { patient_id: { in: [patientA, sibling] }, dedup_key: { startsWith: 'optout-confirm:' } } })).toBe(1);
  });

  it('D-1: a STOP sent to B\'s number opts out only B\'s patient', async () => {
    await post(entryFor('PNID-B', { messages: [stop()] }));
    expect(await marketingOf(patientA)).toBe(true);
    expect(await marketingOf(patientB)).toBe(false);
  });

  it('D-1: one call carrying entries for both organisations routes each to its own organisation', async () => {
    const payload = {
      object: 'whatsapp_business_account',
      entry: [
        { id: 'W1', changes: [{ field: 'messages', value: { metadata: { phone_number_id: 'PNID-A' }, messages: [stop()] } }] },
        { id: 'W2', changes: [{ field: 'messages', value: { metadata: { phone_number_id: 'PNID-B' }, messages: [stop()] } }] },
      ],
    };
    expect((await post(payload)).body.data).toMatchObject({ opted_out: 2 });
    expect(await marketingOf(patientA)).toBe(false);
    expect(await marketingOf(patientB)).toBe(false);
  });

  it('D-2: a status reported on A\'s number moves A\'s message and nothing of B', async () => {
    const res = await post(entryFor('PNID-A', { statuses: [delivered('wamid.A1')] }));
    expect(res.body.data).toMatchObject({ processed: 1 });
    expect(await statusOf(messageA)).toBe('delivered');
    expect(await statusOf(messageB)).toBe('sent');
  });

  it('D-2: B\'s message id reported on A\'s number changes nothing', async () => {
    const res = await post(entryFor('PNID-A', { statuses: [delivered('wamid.B1')] }));
    expect(res.body.data).toMatchObject({ processed: 0 });
    expect(await statusOf(messageB)).toBe('sent');
  });

  it('the same provider id in two organisations is matched inside the entry\'s organisation only', async () => {
    await prisma.message.update({ where: { id: messageB }, data: { provider_message_id: 'wamid.A1' } });
    await post(entryFor('PNID-B', { statuses: [delivered('wamid.A1')] }));
    expect(await statusOf(messageB)).toBe('delivered');
    expect(await statusOf(messageA)).toBe('sent');
  });

  it('a number nobody owns is skipped: nothing changes and the call still succeeds', async () => {
    const res = await post(entryFor('PNID-UNKNOWN', { messages: [stop()], statuses: [delivered('wamid.A1')] }));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ processed: 0, opted_out: 0 });
    expect(await marketingOf(patientA)).toBe(true);
    expect(await statusOf(messageA)).toBe('sent');
  });

  // E1 (audit MSG-07, decision D8): on the shared platform number a STOP belongs to the clinic whose message the patient replied to; without that
  // it is applied to every clinic that messaged the patient from the number in the last 30 days.
  describe('the shared platform number (D8)', () => {
    beforeEach(async () => {
      await prisma.tenantChannelSetting.updateMany({ where: { organization_id: { in: [orgA, orgB] } }, data: { status: 'platform_default', whatsapp_phone_number_id: null } });
      await prisma.message.update({ where: { id: messageA }, data: { sent_at: new Date('2030-03-16T10:00:00Z') } });
      await prisma.message.update({ where: { id: messageB }, data: { sent_at: new Date('2030-03-17T10:00:00Z') } });
    });

    it('a reply to one clinic\'s message (context.id) opts the patient out of that clinic only', async () => {
      const res = await post(entryFor('PLATFORM-NUMBER', { messages: [stop('wamid.A1')] }));
      expect(res.body.data).toMatchObject({ opted_out: 1 });
      expect(await marketingOf(patientA)).toBe(false);
      expect(await marketingOf(patientB)).toBe(true);
    });

    it('a reply to the other clinic\'s message opts out of that one only', async () => {
      await post(entryFor('PLATFORM-NUMBER', { messages: [stop('wamid.B1')] }));
      expect(await marketingOf(patientA)).toBe(true);
      expect(await marketingOf(patientB)).toBe(false);
    });

    it('without context, every clinic that messaged the phone in the last 30 days is opted out of - each records its own opt-out, the sender gets ONE confirmation', async () => {
    whatsappAvailable();
      const res = await post(entryFor('PLATFORM-NUMBER', { messages: [stop()] }));
      expect(res.body.data).toMatchObject({ opted_out: 2 });
      expect(await marketingOf(patientA)).toBe(false);
      expect(await marketingOf(patientB)).toBe(false);
      // Each clinic's own consent row carries the patient reply as its method (a clinic's record is its own).
      const methods = await prisma.marketingConsent.findMany({ where: { patient_id: { in: [patientA, patientB] } }, select: { patient_id: true, marketing_method: true } });
      expect(methods.map((m) => m.marketing_method)).toEqual(['patient_reply', 'patient_reply']);
      // One text for the stop, not one per clinic.
      const confirmations = await prisma.message.findMany({ where: { patient_id: { in: [patientA, patientB] }, dedup_key: { startsWith: 'optout-confirm:' } } });
      expect(confirmations).toHaveLength(1);
      // Several clinics were reached: the text is generic - it names none of them.
      expect(confirmations[0].body).toBe(i18next.getFixedT('ar')('campaign.opt_out_confirmed'));
    });

    it('a clinic that did not message the phone in the last 30 days is not touched at all - nor does it send anything', async () => {
      await prisma.message.update({ where: { id: messageB }, data: { sent_at: new Date('2020-01-01T10:00:00Z') } });
      await post(entryFor('PLATFORM-NUMBER', { messages: [stop()] }));
      expect(await marketingOf(patientB)).toBe(true);
      expect((await prisma.marketingConsent.findUniqueOrThrow({ where: { patient_id: patientB } })).marketing_method).not.toBe('patient_reply');
      expect(await prisma.message.count({ where: { patient_id: patientB, dedup_key: { startsWith: 'optout-confirm:' } } })).toBe(0);
    });

    it('a clinic whose last message to the phone is older than 30 days is left alone', async () => {
      await prisma.message.update({ where: { id: messageA }, data: { sent_at: new Date('2020-01-01T10:00:00Z') } });
      const res = await post(entryFor('PLATFORM-NUMBER', { messages: [stop()] }));
      expect(res.body.data).toMatchObject({ opted_out: 1 });
      expect(await marketingOf(patientA)).toBe(true);
      expect(await marketingOf(patientB)).toBe(false);
    });

    it('a context.id that no clinic owns falls back to the 30-day rule', async () => {
      const res = await post(entryFor('PLATFORM-NUMBER', { messages: [stop('wamid.UNKNOWN')] }));
      expect(res.body.data).toMatchObject({ opted_out: 2 });
    });

    it('nobody messaged the phone: nothing changes', async () => {
      await prisma.message.updateMany({ where: { id: { in: [messageA, messageB] } }, data: { sent_at: new Date('2020-01-01T10:00:00Z') } });
      const res = await post(entryFor('PLATFORM-NUMBER', { messages: [stop('wamid.UNKNOWN')] }));
      expect(res.body.data).toMatchObject({ opted_out: 0 });
      expect(await marketingOf(patientA)).toBe(true);
      expect(await marketingOf(patientB)).toBe(true);
    });
  });
});
