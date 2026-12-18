import request from 'supertest';
import { createHmac } from 'crypto';
import app from '../../src/app';
import { env } from '../../src/config/env';
import redis from '../../src/config/redis';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin } from '../setup/auth';
import { seal } from '../../src/shared/secret-box';
import { recentWebhookErrors } from '../../src/shared/platform-errors';

/**
 * 027 T076 (MVP v1.22 §25 P23, research R6): signatures. The shared address accepts the platform app secrets only; a
 * manually connected number posts to its own address and is checked against ITS app secret; an unknown token is a 404; a
 * clinic's own address never reaches another clinic's number; an entry nobody owns is skipped and noted.
 */
type Env = Record<string, string | undefined>;
const PLATFORM = 'platform-app-secret';
const OWN = 'clinic-own-app-secret';
const TOKEN = 'a'.repeat(64);
const PHONE = '966500002222';
const E164 = `+${PHONE}`;

const sign = (raw: string, secret: string) => `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
const stop = () => ({ from: PHONE, id: 'wamid.IN1', timestamp: '1900000000', type: 'text', text: { body: 'STOP' } });
const payload = (phoneNumberId: string) => ({
  object: 'whatsapp_business_account',
  entry: [{ id: 'W', changes: [{ field: 'messages', value: { metadata: { phone_number_id: phoneNumberId }, messages: [stop()] } }] }],
});
const send = (path: string, body: unknown, secret: string | null) => {
  const raw = JSON.stringify(body);
  const req = request(app).post(path).set('Content-Type', 'application/json');
  return (secret ? req.set('X-Hub-Signature-256', sign(raw, secret)) : req).send(raw);
};

let saved: Env;
let orgA: string;
let orgB: string;
let patientA: string;
let patientB: string;

const marketing = async (patient_id: string) => (await prisma.marketingConsent.findUniqueOrThrow({ where: { patient_id } })).marketing_opt_in;

beforeEach(async () => {
  await resetDb();
  await redis.del('platform:webhook-errors');
  const a = await seedOrgBranchAdmin();
  orgA = a.organizationId;
  orgB = (await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Clinic B' } })).id;
  const branchB = await prisma.branch.create({ data: { organization_id: orgB, name: 'B', code: 'BM', is_main: true } });
  const patient = async (branch_id: string, tag: string) =>
    (await prisma.patient.create({ data: { branch_id, patient_number: `P-${tag}`, first_name: 'Huda', last_name: tag, gender: 'female', date_of_birth: new Date('1992-03-01'), phone: '0500002222', phone_normalized: E164, whatsapp_number: E164, whatsapp_normalized: E164 } })).id;
  patientA = await patient(a.branchId, 'A');
  patientB = await patient(branchB.id, 'B');
  for (const id of [patientA, patientB]) await prisma.marketingConsent.create({ data: { patient_id: id, marketing_opt_in: true } });
  const box = seal(JSON.stringify({ access_token: 'tok-1234', app_secret: OWN }), `organization:${orgA}:whatsapp:credentials`) as never;
  await prisma.tenantChannelSetting.create({ data: { organization_id: orgA, channel: 'whatsapp', provider: 'meta', status: 'connected', whatsapp_phone_number_id: 'PN-A', endpoint_token: TOKEN, credentials: box } });
  await prisma.tenantChannelSetting.create({ data: { organization_id: orgB, channel: 'whatsapp', provider: 'meta', status: 'connected', whatsapp_phone_number_id: 'PN-B' } });
  saved = { WHATSAPP_PROVIDER: env.WHATSAPP_PROVIDER, WHATSAPP_APP_SECRET: env.WHATSAPP_APP_SECRET, META_APP_SECRET: env.META_APP_SECRET };
  Object.assign(env as unknown as Env, { WHATSAPP_PROVIDER: 'meta', WHATSAPP_APP_SECRET: undefined, META_APP_SECRET: PLATFORM });
});
afterEach(() => Object.assign(env as unknown as Env, saved));
afterAll(disconnectDb);

describe('the shared address', () => {
  it('accepts the platform app secret', async () => {
    const res = await send('/api/v1/webhooks/whatsapp', payload('PN-A'), PLATFORM);
    expect(res.status).toBe(200);
    expect(await marketing(patientA)).toBe(false);
    expect(await marketing(patientB)).toBe(true);
  });

  it('refuses a clinic\'s own app secret, an unsigned body and a wrong signature', async () => {
    expect((await send('/api/v1/webhooks/whatsapp', payload('PN-A'), OWN)).status).toBe(401);
    expect((await send('/api/v1/webhooks/whatsapp', payload('PN-A'), null)).status).toBe(401);
    expect(await marketing(patientA)).toBe(true);
  });
});

describe('a manually connected number\'s own address', () => {
  const path = `/api/v1/webhooks/whatsapp/${TOKEN}`;

  it('accepts a body signed with that clinic\'s app secret', async () => {
    const res = await send(path, payload('PN-A'), OWN);
    expect(res.status).toBe(200);
    expect(await marketing(patientA)).toBe(false);
    expect(await marketing(patientB)).toBe(true);
  });

  it('refuses the platform secret and a wrong signature', async () => {
    expect((await send(path, payload('PN-A'), PLATFORM)).status).toBe(401);
    expect((await send(path, payload('PN-A'), 'wrong')).status).toBe(401);
    expect(await marketing(patientA)).toBe(true);
  });

  it('answers 404 to an unknown token', async () => {
    expect((await send(`/api/v1/webhooks/whatsapp/${'b'.repeat(64)}`, payload('PN-A'), OWN)).status).toBe(404);
  });

  it('still takes a STOP reply after the clinic disabled the channel (audit A11a-4)', async () => {
    await prisma.tenantChannelSetting.updateMany({ where: { organization_id: orgA, channel: 'whatsapp' }, data: { status: 'disabled' } });
    try {
      expect((await send(path, payload('PN-A'), OWN)).status).toBe(200);
      expect(await marketing(patientA)).toBe(false);
    } finally {
      await prisma.tenantChannelSetting.updateMany({ where: { organization_id: orgA, channel: 'whatsapp' }, data: { status: 'connected' } });
    }
  });

  it('never touches another clinic through this address, and notes the skipped entry', async () => {
    const res = await send(path, payload('PN-B'), OWN);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ opted_out: 0 });
    expect(await marketing(patientB)).toBe(true);
    await new Promise((r) => setTimeout(r, 50));
    expect((await recentWebhookErrors())[0]).toMatchObject({ reason: 'unknown_number', phone_number_id: 'PN-B' });
  });

  it('answers the handshake with the endpoint token as the verify token', async () => {
    const ok = await request(app).get(path).query({ 'hub.mode': 'subscribe', 'hub.verify_token': TOKEN, 'hub.challenge': '12345' });
    expect(ok.status).toBe(200);
    expect(ok.text).toBe('12345');
    const bad = await request(app).get(path).query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'nope', 'hub.challenge': '12345' });
    expect(bad.status).toBe(403);
  });
});

describe('an entry nobody owns', () => {
  it('is skipped and noted without patient data', async () => {
    const res = await send('/api/v1/webhooks/whatsapp', payload('PN-NOBODY'), PLATFORM);
    expect(res.status).toBe(200);
    expect(await marketing(patientA)).toBe(true);
    await new Promise((r) => setTimeout(r, 50));
    const notes = await recentWebhookErrors();
    expect(notes[0]).toMatchObject({ reason: 'unknown_number', phone_number_id: 'PN-NOBODY' });
    expect(JSON.stringify(notes)).not.toContain(PHONE);
  });
});

/**
 * 044 (MVP v1.42 §13 rule 22, §25 P23; audit 2026-10-25 MSG-02): numbers connected through Embedded Signup post to the shared
 * address, signed with the platform's Meta app secret — and that address answered 404 unless a platform shared number was
 * configured (WHATSAPP_PROVIDER=meta). It now works whenever META_APP_SECRET is set, with its own verify token.
 */
describe('the shared address without a platform shared number (MSG-02)', () => {
  const VERIFY = 'meta-webhook-verify-token-0123456789';
  beforeEach(() => {
    Object.assign(env as unknown as Env, { WHATSAPP_PROVIDER: 'none', META_APP_SECRET: PLATFORM, META_WEBHOOK_VERIFY_TOKEN: VERIFY });
  });
  afterEach(() => {
    Object.assign(env as unknown as Env, { META_WEBHOOK_VERIFY_TOKEN: undefined });
  });

  it('answers Meta\'s handshake with META_WEBHOOK_VERIFY_TOKEN', async () => {
    const ok = await request(app).get('/api/v1/webhooks/whatsapp').query({ 'hub.mode': 'subscribe', 'hub.verify_token': VERIFY, 'hub.challenge': '777' });
    expect(ok.status).toBe(200);
    expect(ok.text).toBe('777');
    expect((await request(app).get('/api/v1/webhooks/whatsapp').query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'nope', 'hub.challenge': '777' })).status).toBe(403);
  });

  it('takes a STOP signed with the platform app secret for an Embedded Signup number', async () => {
    await prisma.tenantChannelSetting.updateMany({ where: { organization_id: orgB, channel: 'whatsapp' }, data: { connection: 'embedded_signup' } });
    const res = await send('/api/v1/webhooks/whatsapp', payload('PN-B'), PLATFORM);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ opted_out: 1 });
    expect(await marketing(patientB)).toBe(false);
    expect(await marketing(patientA)).toBe(true);
  });

  it('still refuses an unsigned post or another secret', async () => {
    expect((await send('/api/v1/webhooks/whatsapp', payload('PN-B'), null)).status).toBe(401);
    expect((await send('/api/v1/webhooks/whatsapp', payload('PN-B'), OWN)).status).toBe(401);
  });

  it('answers 404 when neither a platform number nor META_APP_SECRET is configured', async () => {
    Object.assign(env as unknown as Env, { META_APP_SECRET: undefined });
    expect((await send('/api/v1/webhooks/whatsapp', payload('PN-B'), PLATFORM)).status).toBe(404);
  });
});

/**
 * 044 (audit MSG-06): a post to one clinic's own address acted on every clinic on the platform sender when the entry named the
 * shared number (a clinic that moved from a manual number to the platform sender keeps its address). It acts on that clinic only.
 */
describe('a clinic\'s own address never reaches another clinic (MSG-06)', () => {
  it('applies a report naming the shared number to the address\'s own clinic only', async () => {
    Object.assign(env as unknown as Env, { WHATSAPP_PROVIDER: 'meta', WHATSAPP_PHONE_NUMBER_ID: 'PN-PLATFORM' });
    await prisma.tenantChannelSetting.updateMany({ where: { organization_id: orgA, channel: 'whatsapp' }, data: { status: 'platform_default', whatsapp_phone_number_id: null } });
    await prisma.tenantChannelSetting.updateMany({ where: { organization_id: orgB, channel: 'whatsapp' }, data: { status: 'platform_default', whatsapp_phone_number_id: null } });
    const branchB = await prisma.branch.findFirstOrThrow({ where: { organization_id: orgB } });
    const messageB = await prisma.message.create({
      data: { branch_id: branchB.id, patient_id: patientB, template_type: 'general', channel: 'whatsapp', recipient: E164, body: 'Hi', status: 'sent', sent_at: new Date('2030-03-17T17:00:00Z'), attempts: 1, provider_message_id: 'wamid.B9' },
    });
    const report = {
      object: 'whatsapp_business_account',
      entry: [{ id: 'W', changes: [{ field: 'messages', value: { metadata: { phone_number_id: 'PN-PLATFORM' }, statuses: [{ id: 'wamid.B9', status: 'delivered', timestamp: '1900000000', recipient_id: PHONE }] } }] }],
    };
    const res = await send(`/api/v1/webhooks/whatsapp/${TOKEN}`, report, OWN);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ processed: 0 });
    expect((await prisma.message.findUniqueOrThrow({ where: { id: messageB.id } })).status).toBe('sent');
  });
});
