import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, type SeededContext } from '../setup/auth';
import { env } from '../../src/config/env';
import { setGraphTransport } from '../../src/modules/channel/channel.graph';
import * as channelService from '../../src/modules/channel/channel.service';

/**
 * 027 T075 (research R6): WhatsApp Embedded Signup — the server exchanges the one-time code, subscribes the app,
 * registers the number and reads its display number, all through the Graph transport (replaced here by a script). A failed
 * step connects nothing; a number another clinic owns is refused; the flow is offered only when the platform is configured.
 */
const mutable = env as unknown as Record<string, string | undefined>;
const saved = { id: env.META_APP_ID, secret: env.META_APP_SECRET, config: env.META_EMBEDDED_SIGNUP_CONFIG_ID };
let ctx: SeededContext;
let token: string;
let calls: Array<{ method?: string; url: string; body?: unknown }>;

const reply = (status: number, body: unknown) => ({ status, headers: {}, body: JSON.stringify(body) });
const script = (overrides: Record<string, ReturnType<typeof reply>> = {}) =>
  setGraphTransport(async (o) => {
    calls.push({ method: o.method, url: o.url, body: o.body });
    const key = Object.keys(overrides).find((k) => o.url.includes(k));
    if (key) return overrides[key];
    if (o.url.includes('/oauth/access_token')) return reply(200, { access_token: 'EAAG-exchanged-token-4d4d' });
    if (o.url.includes('/subscribed_apps')) return reply(200, { success: true });
    if (o.url.includes('/register')) return reply(200, { success: true });
    return reply(200, { display_phone_number: '+966 50 123 4567', verified_name: 'Al Noor' });
  });
const connect = (body: Record<string, unknown> = { code: 'one-time-code', waba_id: '9000009', phone_number_id: '9100009' }) =>
  request(app).post('/api/v1/communication/channels/whatsapp/connect').set(bearer(token)).send(body);

beforeAll(async () => {
  await resetDb();
  ctx = await seedOrgBranchAdmin();
  token = await loginAs(app);
});
beforeEach(async () => {
  calls = [];
  mutable.META_APP_ID = 'app-1';
  mutable.META_APP_SECRET = 'app-secret-xyz';
  mutable.META_EMBEDDED_SIGNUP_CONFIG_ID = 'cfg-1';
  await prisma.tenantChannelSetting.deleteMany({ where: { organization_id: ctx.organizationId } });
  script();
});
afterAll(async () => {
  setGraphTransport();
  Object.assign(mutable, { META_APP_ID: saved.id, META_APP_SECRET: saved.secret, META_EMBEDDED_SIGNUP_CONFIG_ID: saved.config });
  await disconnectDb();
});

describe('Embedded Signup', () => {
  it('connects the number: exchange, subscribe, register, read — then sealed credentials and the display number', async () => {
    const res = await connect();
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'connected', connection: 'embedded_signup', sender: '+966 50 123 4567', credentials_hint: '…4d4d' });
    expect(calls.map((c) => `${c.method} ${new URL(c.url).pathname.replace(/^\/v[\d.]+/, '')}`)).toEqual([
      'GET /oauth/access_token', 'POST /9000009/subscribed_apps', 'POST /9100009/register', 'GET /9100009',
    ]);
    const stored = await prisma.tenantChannelSetting.findUniqueOrThrow({ where: { organization_id_channel: { organization_id: ctx.organizationId, channel: 'whatsapp' } } });
    expect(stored).toMatchObject({ whatsapp_phone_number_id: '9100009', whatsapp_business_account_id: '9000009', endpoint_token: null });
    const credentials = channelService.credentialsOf(stored) as { access_token: string; pin: string };
    expect(credentials.access_token).toBe('EAAG-exchanged-token-4d4d');
    expect(credentials.pin).toMatch(/^\d{6}$/);
    expect(JSON.stringify(res.body)).not.toContain('EAAG-exchanged-token');
    expect(JSON.stringify(stored.credentials)).not.toContain('EAAG-exchanged-token');
  });

  it.each([['/oauth/access_token'], ['/subscribed_apps'], ['/register']])('connects nothing when %s fails', async (step) => {
    script({ [step]: reply(400, { error: { message: 'Denied', code: 190 } }) });
    const res = await connect();
    expect(res.status).toBe(422);
    expect(res.body.message).toBe('Could not connect the channel. Try again or contact support.');
    expect(await prisma.tenantChannelSetting.count({ where: { organization_id: ctx.organizationId, channel: 'whatsapp', status: 'connected' } })).toBe(0);
  });

  it('refuses a number another clinic already owns, before calling Meta', async () => {
    const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other' } });
    await prisma.tenantChannelSetting.create({ data: { organization_id: other.id, channel: 'whatsapp', provider: 'meta', whatsapp_phone_number_id: '9100009' } });
    const res = await connect();
    expect(res.status).toBe(409);
    expect(calls).toHaveLength(0);
  });

  it('is offered only when the platform has the app id, the configuration id and the app secret', async () => {
    const get = () => request(app).get('/api/v1/communication/channels').set(bearer(token));
    expect((await get()).body.data.embedded_signup).toEqual({ app_id: 'app-1', config_id: 'cfg-1', graph_version: env.META_GRAPH_VERSION });
    mutable.META_APP_SECRET = undefined;
    expect((await get()).body.data.embedded_signup).toBeNull();
    expect((await connect()).status).toBe(409);
  });

  it('validates the three values the browser hands over', async () => {
    expect((await connect({ code: 'c' })).status).toBe(422);
  });
  // C3-08: the ids go into Graph paths - digits only.
  it.each([['123/', '456'], ['123', '../456'], ['12 3', '456'], ['', '456'], ['1'.repeat(31), '456']])('C3-08: refuses waba_id %p / phone_number_id %p', async (waba, phone) => {
    const res = await connect({ code: 'one-time-code', waba_id: waba, phone_number_id: phone });
    expect(res.status).toBe(422);
  });

});
