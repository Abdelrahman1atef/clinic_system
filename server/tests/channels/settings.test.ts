import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, type SeededContext } from '../setup/auth';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, stepUp, type PlatformSessionInfo } from '../setup/platform';
import * as channelService from '../../src/modules/channel/channel.service';
import * as channelRepository from '../../src/modules/channel/channel.repository';
import { seal } from '../../src/shared/secret-box';

/**
 * 027 T074 (MVP v1.22 §25 P3–P4): the operator's channel settings — write-only credentials (sealed, only a hint comes
 * back), a verification before a channel connects, a phone number owned by one clinic, an SMS address that must be public
 * https, disable / platform default with a reason, and a clinic that sees status and sender but never a credential.
 */
let ctx: SeededContext;
let owner: PlatformSessionInfo;
let support: PlatformSessionInfo;
let clinicToken: string;

const url = (channel: string, rest = '') => `${PLATFORM_API}/tenants/${ctx.organizationId}/channels/${channel}${rest}`;
const put = (channel: string, body: Record<string, unknown>, session = owner) => request(app).put(url(channel)).set(platformBearer(session.token)).send(body);
const post = (channel: string, rest: string, body: Record<string, unknown> = {}, session = owner) => request(app).post(url(channel, rest)).set(platformBearer(session.token)).send(body);
const row = (channel: string) => prisma.tenantChannelSetting.findUniqueOrThrow({ where: { organization_id_channel: { organization_id: ctx.organizationId, channel: channel as 'whatsapp' } } });

const TOKEN = 'EAAG-super-secret-token-7f3a';
const APP_SECRET = 'clinic-meta-app-secret-55';
const meta = (phone = '1000001') => ({ provider: 'meta', sender: 'Al Noor', whatsapp_business_account_id: '2000001', whatsapp_phone_number_id: phone, credentials: { access_token: TOKEN, app_secret: APP_SECRET } });

const originals = { ...channelService.verifiers };

beforeAll(async () => {
  setLimitOverride('platform-signin', 10_000);
  await resetDb();
  ctx = await seedOrgBranchAdmin();
  clinicToken = await loginAs(app);
  owner = await platformSignIn(app, await createAdmin({ role: 'platform_owner' }));
  await stepUp(app, owner);
  support = await platformSignIn(app, await createAdmin({ role: 'platform_support' }));
  await stepUp(app, support);
});
beforeEach(async () => {
  await prisma.tenantChannelSetting.deleteMany({ where: { organization_id: ctx.organizationId } });
  Object.assign(channelService.verifiers, originals);
});
afterAll(async () => {
  setLimitOverride('platform-signin', undefined);
  await disconnectDb();
});

describe('saving credentials', () => {
  it('stores them sealed, answers with a hint only, and waits for a verification', async () => {
    const res = await put('whatsapp', meta());
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ channel: 'whatsapp', status: 'not_connected', connection: 'manual', credentials_hint: '…7f3a' });
    expect(JSON.stringify(res.body)).not.toContain(TOKEN);
    expect(JSON.stringify(res.body)).not.toContain(APP_SECRET);
    const stored = await row('whatsapp');
    expect(JSON.stringify(stored.credentials)).not.toContain(TOKEN);
    expect(stored.endpoint_token).toMatch(/^[0-9a-f]{64}$/);
    expect(channelService.credentialsOf(stored)).toEqual({ access_token: TOKEN, app_secret: APP_SECRET });
  });

  it('keeps the webhook token when the credentials are replaced', async () => {
    await put('whatsapp', meta());
    const first = (await row('whatsapp')).endpoint_token;
    await put('whatsapp', { ...meta(), credentials: { access_token: 'another-token-1234', app_secret: APP_SECRET } });
    expect((await row('whatsapp')).endpoint_token).toBe(first);
  });

  // E1 (audit C6-15): Graph ids are digits (at most 40 - the column's length), so a longer or non-numeric id is a 400, never a 500 or a Graph path.
  it.each(['', 'abc', '123/456', '../1', '1'.repeat(41), '12 34'])('refuses the phone number id %j with a validation error', async (id) => {
    const res = await put('whatsapp', { ...meta(), whatsapp_phone_number_id: id });
    expect(res.status).toBe(400);
  });

  it('refuses a business account id that is not digits, and accepts 40 digits', async () => {
    expect((await put('whatsapp', { ...meta(), whatsapp_business_account_id: 'waba-1' })).status).toBe(400);
    expect((await put('whatsapp', { ...meta('1'.repeat(40)), whatsapp_business_account_id: '2'.repeat(40) })).status).toBe(200);
  });

  it('answers 409, not 500, when the unique index refuses a number another clinic connected between the check and the save', async () => {
    const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Racing clinic', slug: 'racing-clinic' } });
    await prisma.tenantChannelSetting.create({ data: { organization_id: other.id, channel: 'whatsapp', provider: 'meta', whatsapp_phone_number_id: '3000001', status: 'connected' } });
    // The pre-check is bypassed: it sees nothing (as when the other clinic's row is written a moment later).
    const spy = jest.spyOn(channelRepository, 'phoneNumberIdTakenBy').mockResolvedValue(false as never);
    try {
      const res = await put('whatsapp', meta('3000001'));
      expect(res.status).toBe(409);
    } finally {
      spy.mockRestore();
    }
  });

  it('refuses a phone number that belongs to another clinic', async () => {
    const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other' } });
    await prisma.tenantChannelSetting.create({ data: { organization_id: other.id, channel: 'whatsapp', provider: 'meta', whatsapp_phone_number_id: '5550001' } });
    const res = await put('whatsapp', meta('5550001'));
    expect(res.status).toBe(409);
    expect(res.body.message).toBe('This WhatsApp number is already connected to another clinic.');
  });

  it.each(['http://sms.example.com/send', 'https://127.0.0.1/send', 'https://10.0.0.5/send', 'https://user:pw@8.8.8.8/send', 'not a url'])(
    'refuses the SMS gateway address %s',
    async (api_url) => {
      const res = await put('sms', { provider: 'http', sender: 'Clinic', credentials: { api_url, api_key: 'key-12345678' } });
      expect([400, 422]).toContain(res.status);
      expect(await prisma.tenantChannelSetting.count({ where: { organization_id: ctx.organizationId, channel: 'sms', credentials: { not: undefined } } })).toBe(0);
    }
  );

  it('accepts a public https gateway address', async () => {
    const res = await put('sms', { provider: 'http', sender: 'Clinic', credentials: { api_url: 'https://8.8.8.8/send', api_key: 'key-12345678' } });
    expect(res.status).toBe(200);
    expect(res.body.data.credentials_hint).toBe('…5678');
  });

  // Audit C6-11: the promotional sender ID of the clinic's own SMS setting (the clinic registers it; campaigns use it, nothing else does).
  it('C6-11: stores the promotional sender on the SMS setting, shows it, refuses an over-long one, and ignores it on other channels', async () => {
    const sms = { provider: 'http', sender: 'Clinic', credentials: { api_url: 'https://8.8.8.8/send', api_key: 'key-12345678' } };
    const res = await put('sms', { ...sms, marketing_sender: ' Clinic-AD ' });
    expect(res.status).toBe(200);
    expect(res.body.data.marketing_sender).toBe('Clinic-AD');
    expect((await put('sms', { ...sms, marketing_sender: 'x'.repeat(121) })).status).toBe(400);
    expect((await put('sms', { ...sms, marketing_sender: null })).body.data.marketing_sender).toBeNull();
    const other = await put('whatsapp', { ...meta('1000002'), marketing_sender: 'Nope' });
    expect(other.body.data.marketing_sender).toBeNull();
  });

  it('refuses a provider that does not belong to the channel, and a missing field', async () => {
    expect((await put('whatsapp', { ...meta(), provider: 'smtp' })).status).toBe(400);
    expect((await put('whatsapp', { ...meta(), credentials: {} })).status).toBe(400);
    expect((await put('email', { provider: 'smtp', credentials: { host: 'smtp.example.com', port: 70000 } })).status).toBe(400);
  });

  // Finish plan B3 (audit C3-06): an SMTP server the operator types is held to the same rule as an SMS gateway address.
  it.each(['127.0.0.1', '10.0.0.5', '169.254.169.254', '[::1]', 'localhost'])('C3-06: refuses the SMTP host %s (422), never stores it', async (host) => {
    const res = await put('email', { provider: 'smtp', credentials: { host, port: 587 } });
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body)).toContain('credentials.host');
  });

  it('needs the channels:write permission and a fresh code', async () => {
    expect((await put('whatsapp', meta(), support)).status).toBe(403);
    const fresh = await platformSignIn(app, await createAdmin({ role: 'platform_owner' }));
    const res = await put('whatsapp', meta(), fresh);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('step_up_required');
  });
});

/**
 * 044 (MVP v1.42 §13 rule 22, §25 P20/P23; audit 2026-10-25 MSG-01): a manually connected number's STOP replies and delivery
 * reports came to an address nobody was ever shown, and without its optional app secret every post was refused — marketing
 * went on after STOP. The app secret is required; the address and verify token are shown to the operator who connects it.
 */
describe('a manually connected WhatsApp number\'s webhook (MSG-01)', () => {
  it('refuses a number without its app secret — nothing is stored', async () => {
    const res = await put('whatsapp', { ...meta(), credentials: { access_token: TOKEN } });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain('credentials.app_secret');
    expect(await prisma.tenantChannelSetting.count({ where: { organization_id: ctx.organizationId, channel: 'whatsapp' } })).toBe(0);
  });

  it('answers the webhook address and verify token to the operator who saved it', async () => {
    const res = await put('whatsapp', meta());
    const token = (await row('whatsapp')).endpoint_token as string;
    expect(res.body.data.webhook).toEqual({ url: expect.stringMatching(new RegExp(`/api/v1/webhooks/whatsapp/${token}$`)), verify_token: token });
  });

  it('shows it again only with channels:write and a fresh code', async () => {
    await put('whatsapp', meta());
    const token = (await row('whatsapp')).endpoint_token as string;
    const again = await request(app).get(url('whatsapp', '/webhook')).set(platformBearer(owner.token));
    expect(again.status).toBe(200);
    expect(again.body.data).toEqual({ url: expect.stringContaining(token), verify_token: token });
    expect((await request(app).get(url('whatsapp', '/webhook')).set(platformBearer(support.token))).status).toBe(403);
    const fresh = await platformSignIn(app, await createAdmin({ role: 'platform_owner' }));
    expect((await request(app).get(url('whatsapp', '/webhook')).set(platformBearer(fresh.token))).status).toBe(403);
  });

  it('never puts the token in the list or the clinic\'s view', async () => {
    await put('whatsapp', meta());
    const token = (await row('whatsapp')).endpoint_token as string;
    const list = await request(app).get(`${PLATFORM_API}/tenants/${ctx.organizationId}/channels`).set(platformBearer(support.token));
    expect(JSON.stringify(list.body)).not.toContain(token);
    expect(JSON.stringify((await request(app).get('/api/v1/communication/channels').set(bearer(clinicToken))).body)).not.toContain(token);
  });

  it('refuses to verify a number saved before the app secret was required, saying why', async () => {
    await put('whatsapp', meta());
    const stored = await row('whatsapp');
    const box = seal(JSON.stringify({ access_token: TOKEN }), `organization:${ctx.organizationId}:whatsapp:credentials`) as never;
    await prisma.tenantChannelSetting.update({ where: { id: stored.id }, data: { credentials: box } });
    channelService.verifiers.meta = async () => '+966 50 000 0001';
    const res = await post('whatsapp', '/verify');
    expect(res.status).toBe(422);
    expect((await row('whatsapp')).last_error).toMatch(/app secret/i);
  });
});

describe('verifying', () => {
  it('connects the channel and records the sender the provider reports', async () => {
    await put('whatsapp', meta());
    channelService.verifiers.meta = async () => '+966 50 000 0001';
    const res = await post('whatsapp', '/verify', {}, support);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'connected', sender: '+966 50 000 0001', last_error: null });
    expect((await row('whatsapp')).verified_at).not.toBeNull();
  });

  it('keeps the provider\'s words and does not connect when it refuses', async () => {
    await put('whatsapp', meta());
    channelService.verifiers.meta = async () => {
      throw new Error('Invalid OAuth access token');
    };
    const res = await post('whatsapp', '/verify');
    expect(res.status).toBe(422);
    const stored = await row('whatsapp');
    expect(stored.status).toBe('not_connected');
    expect(stored.last_error).toBe('Invalid OAuth access token');
  });

  it('moves a connected channel to error when a later verification fails', async () => {
    await put('whatsapp', meta());
    channelService.verifiers.meta = async () => '+966 50 000 0001';
    await post('whatsapp', '/verify');
    channelService.verifiers.meta = async () => {
      throw new Error('Token expired');
    };
    expect((await post('whatsapp', '/verify')).status).toBe(422);
    expect((await row('whatsapp')).status).toBe('error');
  });

  it('refuses a channel with nothing saved', async () => {
    expect((await post('sms', '/verify')).status).toBe(409);
  });
});

describe('disable and platform default', () => {
  it('disables a channel with a reason', async () => {
    expect((await post('sms', '/disable', {})).status).toBe(400);
    const res = await post('sms', '/disable', { reason: 'Abuse reports' });
    expect(res.status).toBe(200);
    expect((await row('sms')).status).toBe('disabled');
  });

  it('puts a clinic on the platform sender and back', async () => {
    expect((await post('whatsapp', '/platform-default', { enabled: true, reason: 'Pilot' })).body.data.status).toBe('platform_default');
    expect((await post('whatsapp', '/platform-default', { enabled: false, reason: 'Own number now' })).body.data.status).toBe('not_connected');
  });

  it('lists the three channels, a missing row reading as the legacy platform default', async () => {
    const res = await request(app).get(`${PLATFORM_API}/tenants/${ctx.organizationId}/channels`).set(platformBearer(support.token));
    expect(res.status).toBe(200);
    expect(res.body.data.items.map((i: { channel: string }) => i.channel).sort()).toEqual(['email', 'sms', 'whatsapp']);
  });
});

describe('the clinic\'s own view', () => {
  it('shows status, sender and last error, never a credential, and never the Embedded Signup secrets', async () => {
    await put('whatsapp', meta());
    channelService.verifiers.meta = async () => '+966 50 000 0001';
    await post('whatsapp', '/verify');
    const res = await request(app).get('/api/v1/communication/channels').set(bearer(clinicToken));
    expect(res.status).toBe(200);
    const whatsapp = res.body.data.items.find((i: { channel: string }) => i.channel === 'whatsapp');
    expect(whatsapp).toEqual({ channel: 'whatsapp', status: 'connected', sender: '+966 50 000 0001', connection: 'manual', last_error: null });
    const text = JSON.stringify(res.body);
    for (const secret of [TOKEN, '7f3a', 'endpoint_token', 'credentials']) expect(text).not.toContain(secret);
  });
});
