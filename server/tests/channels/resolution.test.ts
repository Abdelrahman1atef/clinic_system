import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { env } from '../../src/config/env';
import { driverForOrganization, isChannelAvailable, CHANNEL_NOT_CONNECTED } from '../../src/modules/channel/channel.driver';
import * as channelService from '../../src/modules/channel/channel.service';
import { PermanentChannelError, resetChannels, sentIdentity, sentMessages } from '../../src/shared/channels';
import { seal } from '../../src/shared/secret-box';

/**
 * 027 T073 (MVP v1.22 §25 P3, P7): which identity sends. No row = legacy platform sender; platform_default = the env
 * identity; connected = the clinic's own (decrypted for the driver only); anything else refuses permanently — and
 * never through another clinic's or the platform's identity.
 */
const mutable = env as unknown as Record<string, string>;
const saved = { w: env.WHATSAPP_PROVIDER, s: env.SMS_PROVIDER, e: env.EMAIL_PROVIDER };
let ctx: SeededContext;

const message = (id: string) => ({ id, channel: 'whatsapp' as const, recipient: '+966500000001', body: 'hello', language: 'en' as const });
const connect = (organization_id: string, token = 'EAAG-clinic-token-9z9z') =>
  prisma.tenantChannelSetting.upsert({
    where: { organization_id_channel: { organization_id, channel: 'whatsapp' } },
    update: {},
    create: {
      organization_id, channel: 'whatsapp', provider: 'meta', status: 'connected', sender: '+966 11 111 1111', whatsapp_phone_number_id: `pn-${organization_id}`,
      credentials: seal(JSON.stringify({ access_token: token }), `organization:${organization_id}:whatsapp:credentials`) as never, credentials_hint: '…9z9z',
    },
  });

beforeAll(async () => {
  await resetDb();
  ctx = await seedOrgBranchAdmin();
});
beforeEach(async () => {
  resetChannels();
  mutable.WHATSAPP_PROVIDER = 'log';
  await prisma.tenantChannelSetting.deleteMany({});
});
afterAll(async () => {
  mutable.WHATSAPP_PROVIDER = saved.w;
  mutable.SMS_PROVIDER = saved.s;
  mutable.EMAIL_PROVIDER = saved.e;
  await disconnectDb();
});

describe('driverForOrganization', () => {
  it('keeps the legacy platform sender when the clinic has no setting row', async () => {
    expect(await isChannelAvailable(ctx.organizationId, 'whatsapp')).toBe(true);
    await (await driverForOrganization(ctx.organizationId, 'whatsapp')).send(message('m1'));
    expect(sentMessages.map((m) => m.id)).toEqual(['m1']);
    expect(sentIdentity.has('m1')).toBe(false);
  });

  it('uses the platform identity for platform_default, and is unavailable when the platform has none', async () => {
    await prisma.tenantChannelSetting.create({ data: { organization_id: ctx.organizationId, channel: 'whatsapp', provider: 'meta', status: 'platform_default' } });
    expect(await isChannelAvailable(ctx.organizationId, 'whatsapp')).toBe(true);
    mutable.WHATSAPP_PROVIDER = 'none';
    expect(await isChannelAvailable(ctx.organizationId, 'whatsapp')).toBe(false);
  });

  it('sends a connected clinic through its own decrypted configuration', async () => {
    await connect(ctx.organizationId);
    expect(await isChannelAvailable(ctx.organizationId, 'whatsapp')).toBe(true);
    await (await driverForOrganization(ctx.organizationId, 'whatsapp')).send(message('m2'));
    expect(sentIdentity.get('m2')).toMatchObject({ provider: 'meta', sender: '+966 11 111 1111', hint: '…9z9z' });
    expect(JSON.stringify([...sentIdentity.values()])).not.toContain('EAAG-clinic-token');
  });

  it.each(['not_connected', 'disabled', 'error'] as const)('refuses permanently when the channel is %s, never falling back to the platform sender', async (status) => {
    await prisma.tenantChannelSetting.create({ data: { organization_id: ctx.organizationId, channel: 'whatsapp', provider: 'meta', status } });
    expect(await isChannelAvailable(ctx.organizationId, 'whatsapp')).toBe(false);
    const driver = await driverForOrganization(ctx.organizationId, 'whatsapp');
    await expect(driver.send(message('m3'))).rejects.toThrow(PermanentChannelError);
    await expect(driver.send(message('m3'))).rejects.toMatchObject({ message: CHANNEL_NOT_CONNECTED });
    expect(sentMessages).toHaveLength(0);
  });

  it('marks the channel error when stored credentials cannot be opened (wrong organisation in the box)', async () => {
    const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other' } });
    // A box sealed for another organisation must not open for this one.
    await prisma.tenantChannelSetting.create({
      data: {
        organization_id: ctx.organizationId, channel: 'whatsapp', provider: 'meta', status: 'connected', whatsapp_phone_number_id: 'pn-x',
        credentials: seal(JSON.stringify({ access_token: 'x' }), `organization:${other.id}:whatsapp:credentials`) as never,
      },
    });
    expect(await isChannelAvailable(ctx.organizationId, 'whatsapp')).toBe(false);
    expect((await prisma.tenantChannelSetting.findFirstOrThrow({ where: { organization_id: ctx.organizationId, channel: 'whatsapp' } })).status).toBe('error');
  });

  it('keeps two clinics apart: each message leaves under its own identity', async () => {
    const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other' } });
    await connect(ctx.organizationId, 'EAAG-first-1111');
    await connect(other.id, 'EAAG-second-2222');
    await (await driverForOrganization(ctx.organizationId, 'whatsapp')).send(message('a'));
    await (await driverForOrganization(other.id, 'whatsapp')).send(message('b'));
    expect(sentIdentity.get('a')).toMatchObject({ phone_number_id: `pn-${ctx.organizationId}` });
    expect(sentIdentity.get('b')).toMatchObject({ phone_number_id: `pn-${other.id}` });
  });

  it('reports the status of each channel for the clinic\'s settings page', async () => {
    await connect(ctx.organizationId);
    mutable.SMS_PROVIDER = 'none';
    expect(await channelService.modesFor(ctx.organizationId)).toMatchObject({ whatsapp: 'meta', sms: 'none' });
  });
});
