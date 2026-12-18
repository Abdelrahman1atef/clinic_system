import { prisma, resetDb, disconnectDb } from '../setup/db';
import { env } from '../../src/config/env';
import * as channelService from '../../src/modules/channel/channel.service';
import { provisionAllOrganizations } from '../../src/modules/permission/permission.service';

/** 027 T008: the boot step keeps today's clinic sending through the env identity; it never overwrites an operator's choice. */
const mutable = env as unknown as Record<string, string>;
const saved = { w: env.WHATSAPP_PROVIDER, s: env.SMS_PROVIDER, e: env.EMAIL_PROVIDER };

beforeEach(async () => {
  await resetDb();
  mutable.WHATSAPP_PROVIDER = 'log';
  mutable.SMS_PROVIDER = 'none';
  mutable.EMAIL_PROVIDER = 'log';
});
afterAll(async () => {
  mutable.WHATSAPP_PROVIDER = saved.w;
  mutable.SMS_PROVIDER = saved.s;
  mutable.EMAIL_PROVIDER = saved.e;
  await disconnectDb();
});

const statuses = async (organization_id: string) =>
  Object.fromEntries(
    (await prisma.tenantChannelSetting.findMany({ where: { organization_id } })).map((r) => [r.channel, r.status])
  );

describe('promoteEnvChannels', () => {
  it('creates the three rows and promotes only channels whose env provider is configured', async () => {
    const org = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Legacy' } });
    const result = await channelService.promoteEnvChannels(org.id);
    expect(result).toEqual({ created: 3, promoted: 2 });
    expect(await statuses(org.id)).toEqual({ whatsapp: 'platform_default', sms: 'not_connected', email: 'platform_default' });
  });

  it('leaves a clinic from self-service sign-up not connected, like one created in the console (audit A11a-2)', async () => {
    const org = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Signed up', signup_at: new Date() } });
    expect(await channelService.promoteEnvChannels(org.id)).toEqual({ created: 3, promoted: 0 });
    expect(await statuses(org.id)).toEqual({ whatsapp: 'not_connected', sms: 'not_connected', email: 'not_connected' });
  });

  it('is insert-only: a second run changes nothing', async () => {
    const org = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Legacy' } });
    await channelService.promoteEnvChannels(org.id);
    expect(await channelService.promoteEnvChannels(org.id)).toEqual({ created: 0, promoted: 0 });
  });

  it('never touches a setting an operator has changed', async () => {
    const org = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Operated' } });
    await channelService.promoteEnvChannels(org.id);
    await prisma.tenantChannelSetting.updateMany({
      where: { organization_id: org.id, channel: 'whatsapp' },
      data: { status: 'not_connected', updated_by: '11111111-1111-4111-8111-111111111111' },
    });
    await channelService.promoteEnvChannels(org.id);
    expect((await statuses(org.id)).whatsapp).toBe('not_connected');
  });

  it('runs for every organisation from provisionAllOrganizations', async () => {
    const a = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'A' } });
    const b = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'B' } });
    await provisionAllOrganizations();
    expect((await statuses(a.id)).whatsapp).toBe('platform_default');
    expect((await statuses(b.id)).email).toBe('platform_default');
  });
});
