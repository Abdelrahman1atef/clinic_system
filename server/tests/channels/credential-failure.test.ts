import { prisma, resetDb, disconnectDb } from '../setup/db';
import { PermanentChannelError, TemporaryChannelError, type ChannelDriver } from '../../src/shared/channels';
import { isCredentialFailure, markingCredentialFailures } from '../../src/modules/channel/channel.driver';

/**
 * Audit 2026-10-19 (A11a-3; MVP v1.22 §25 P22): a clinic's revoked WhatsApp token (or a changed SMTP password) failed
 * every message one by one while the channel still showed *connected* — the Owner was never asked to reconnect. An answer
 * that says the credentials stopped working now marks the channel `error`; a failure of one message does not.
 */
describe('a clinic channel whose credentials stop working (audit A11a-3)', () => {
  let orgId: string;
  const failing = (err: Error): ChannelDriver => ({ channel: 'whatsapp', mode: 'meta', send: async () => { throw err; } });
  const status = async () => (await prisma.tenantChannelSetting.findFirstOrThrow({ where: { organization_id: orgId, channel: 'whatsapp' } })).status;

  beforeEach(async () => {
    await resetDb();
    orgId = (await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Clinic' } })).id;
    await prisma.tenantChannelSetting.create({ data: { organization_id: orgId, channel: 'whatsapp', provider: 'meta', status: 'connected', whatsapp_phone_number_id: 'PN-1' } });
  });
  afterAll(disconnectDb);

  it('tells credential failures from failures of one message', () => {
    expect(isCredentialFailure('whatsapp', new PermanentChannelError('Invalid OAuth access token', 190))).toBe(true);
    expect(isCredentialFailure('whatsapp', new PermanentChannelError('Permission removed', 200))).toBe(true);
    expect(isCredentialFailure('sms', new PermanentChannelError('Unauthorized', 401))).toBe(true);
    expect(isCredentialFailure('email', new PermanentChannelError('Authentication failed', 535))).toBe(true);
    expect(isCredentialFailure('whatsapp', new PermanentChannelError('Message undeliverable', 131026))).toBe(false);
    expect(isCredentialFailure('whatsapp', new TemporaryChannelError('Rate limited', 4))).toBe(false);
  });

  it('marks the channel error on a revoked token and keeps it connected on a failure of one message', async () => {
    const message = { to: '+966500000001', body: 'Hello' } as never;
    await expect(markingCredentialFailures(orgId, 'whatsapp', failing(new PermanentChannelError('Message undeliverable', 131026))).send(message)).rejects.toThrow();
    expect(await status()).toBe('connected');
    await expect(markingCredentialFailures(orgId, 'whatsapp', failing(new PermanentChannelError('Invalid OAuth access token', 190))).send(message)).rejects.toThrow();
    expect(await status()).toBe('error');
  });
});
