import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, type SeededContext } from '../setup/auth';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, stepUp, type PlatformSessionInfo } from '../setup/platform';
import { settle } from '../../src/modules/platform-audit/platform-audit.service';
import { logger } from '../../src/config/logger';
import * as channelService from '../../src/modules/channel/channel.service';
import { setGraphTransport } from '../../src/modules/channel/channel.graph';
import { env } from '../../src/config/env';

/**
 * 027 T077 (MVP v1.22 §25 P3, FR-016): no credential value — token, API key, SMTP password, app secret, PIN, endpoint
 * token — appears in any answer, platform or clinic audit entry, CSV export or log line, whatever the route.
 */
const SECRETS = ['EAAG-secret-token-QQ77', 'sms-key-ZZ99-secret', 'smtp-password-PP55-secret', 'app-secret-AA11-secret'];
let ctx: SeededContext;
let owner: PlatformSessionInfo;
let clinicToken: string;
const logged: string[] = [];

const orgUrl = (rest = '') => `${PLATFORM_API}/tenants/${ctx.organizationId}${rest}`;
const asOwner = (method: 'get' | 'put' | 'post', url: string) => request(app)[method](url).set(platformBearer(owner.token));

beforeAll(async () => {
  setLimitOverride('platform-signin', 10_000);
  await resetDb();
  ctx = await seedOrgBranchAdmin();
  clinicToken = await loginAs(app);
  owner = await platformSignIn(app, await createAdmin({ role: 'platform_owner' }));
  await stepUp(app, owner);
  for (const level of ['info', 'warn', 'error', 'debug'] as const) {
    jest.spyOn(logger, level).mockImplementation(((...args: unknown[]) => {
      logged.push(JSON.stringify(args));
      return logger;
    }) as never);
  }
});
afterAll(async () => {
  jest.restoreAllMocks();
  setGraphTransport();
  setLimitOverride('platform-signin', undefined);
  await disconnectDb();
});

describe('credentials stay write-only', () => {
  it('appear nowhere after being saved, verified, rotated and failed', async () => {
    const answers: string[] = [];
    const keep = (res: request.Response) => {
      answers.push(res.text ?? JSON.stringify(res.body));
      return res;
    };
    // 044 (MSG-01): the save answer and the step-up webhook read carry the endpoint token (the operator must type it into Meta's
    // dashboard) — and nothing else does.
    const webhookAnswers: string[] = [];
    const saved = await asOwner('put', orgUrl('/channels/whatsapp')).send({ provider: 'meta', whatsapp_phone_number_id: '9100001', credentials: { access_token: SECRETS[0], app_secret: SECRETS[3] } }); // E1 (C6-15): Graph ids are digits
    expect(saved.status).toBe(200); // a refused save would have no webhook block, and the check below would read as a leak
    webhookAnswers.push(saved.text);
    webhookAnswers.push((await asOwner('get', orgUrl('/channels/whatsapp/webhook'))).text);
    keep(await asOwner('put', orgUrl('/channels/sms')).send({ provider: 'http', credentials: { api_url: 'https://8.8.8.8/send', api_key: SECRETS[1] } }));
    keep(await asOwner('put', orgUrl('/channels/email')).send({ provider: 'smtp', credentials: { host: 'smtp.example.com', port: 587, user: 'u', password: SECRETS[2] } }));
    channelService.verifiers.meta = async () => '+966 50 000 0001';
    keep(await asOwner('post', orgUrl('/channels/whatsapp/verify')).send({}));
    channelService.verifiers.meta = async () => {
      throw new Error('Token rejected');
    };
    keep(await asOwner('post', orgUrl('/channels/whatsapp/verify')).send({}));
    keep(await asOwner('get', orgUrl('/channels')));
    keep(await asOwner('get', orgUrl()));
    keep(await asOwner('get', `${PLATFORM_API}/tenants`));
    keep(await asOwner('get', `${PLATFORM_API}/tenants?format=csv`));
    keep(await asOwner('get', orgUrl('/audit-logs')));
    keep(await asOwner('get', `${PLATFORM_API}/audit-logs`));
    keep(await request(app).get('/api/v1/communication/channels').set(bearer(clinicToken)));
    keep(await request(app).get('/api/v1/audit-logs').set(bearer(clinicToken)));
    await settle();

    const stored = await prisma.tenantChannelSetting.findMany({ where: { organization_id: ctx.organizationId } });
    const endpointToken = stored.find((s) => s.channel === 'whatsapp')?.endpoint_token as string;
    const tables = JSON.stringify([
      await prisma.platformAuditLog.findMany(),
      await prisma.auditLog.findMany(),
      stored.map((s) => ({ ...s, credentials: undefined, endpoint_token: undefined })),
    ]);
    const everything = [...answers, tables, ...logged].join('\n');
    const where = (secret: string) => (answers.some((a) => a.includes(secret)) ? 'answer' : tables.includes(secret) ? 'table' : logged.some((l) => l.includes(secret)) ? 'log' : 'none');
    expect([...SECRETS, endpointToken].map(where)).toEqual(Array(SECRETS.length + 1).fill('none'));
    expect(webhookAnswers.every((a) => a.includes(endpointToken) && !SECRETS.some((secret) => a.includes(secret)))).toBe(true);
    // The sealed box itself is ciphertext: no secret either.
    expect(JSON.stringify(stored.map((s) => s.credentials)).includes(SECRETS[0])).toBe(false);
  });

  it('the Embedded Signup exchange leaves no token or PIN in the log or the audit entry', async () => {
    Object.assign(env as unknown as Record<string, string>, { META_APP_ID: 'app', META_APP_SECRET: 'ES-app-secret-9', META_EMBEDDED_SIGNUP_CONFIG_ID: 'cfg' });
    setGraphTransport(async (o) => {
      const body = o.url.includes('/oauth/access_token') ? { access_token: 'ES-token-VV33' } : { display_phone_number: '+966 50 000 0002', success: true };
      return { status: 200, headers: {}, body: JSON.stringify(body) };
    });
    logged.length = 0;
    const res = await request(app).post('/api/v1/communication/channels/whatsapp/connect').set(bearer(clinicToken)).send({ code: 'ES-code-1', waba_id: '9000001', phone_number_id: '9100003' });
    expect(res.status).toBe(200);
    const pin = (channelService.credentialsOf(await prisma.tenantChannelSetting.findUniqueOrThrow({ where: { organization_id_channel: { organization_id: ctx.organizationId, channel: 'whatsapp' } } })) as { pin: string }).pin;
    const audit = JSON.stringify(await prisma.auditLog.findMany({ orderBy: { created_at: 'desc' }, take: 3 }));
    const everything = [res.text, audit, ...logged].join('\n');
    for (const secret of ['ES-token-VV33', 'ES-app-secret-9', 'ES-code-1', `"pin":"${pin}"`]) expect(everything.includes(secret)).toBe(false);
  });
});
