import type { MessageChannel } from '@prisma/client';
import { env, isTest } from '../../config/env';
import { driverFor as platformDriverFor, PermanentChannelError, type Channel, type ChannelDriver } from '../../shared/channels';
import { httpSmsDriver } from '../../shared/channels/http-sms';
import { memoryDriver } from '../../shared/channels/memory';
import { metaWhatsAppDriver } from '../../shared/channels/meta-whatsapp';
import { smtpEmailDriver } from '../../shared/channels/smtp-email';
import * as channelRepository from './channel.repository';
import * as channelService from './channel.service';
import type { HttpCredentials, MetaCredentials, SmtpCredentials } from './channel.service';
import { GRAPH_HOST } from './channel.graph';

/** The fail reason of a message on a channel the clinic has not connected (or that is disabled / in error). */
export const CHANNEL_NOT_CONNECTED = 'message.fail.channel_not_connected';

const refuse = (channel: Channel): ChannelDriver => ({
  channel,
  mode: 'none',
  async send() {
    throw new PermanentChannelError(CHANNEL_NOT_CONNECTED, 'not_connected');
  },
});

/**
 * Audit 2026-10-19 (A11a-3, §25 P22): an answer that says the clinic's own credentials stopped working — Meta 190 (token
 * expired or revoked), 10 and 200–299 (permission removed), HTTP 401/403, SMTP 535 / EAUTH. Any other permanent failure
 * concerns the one message (a bad number, a template refused) and leaves the channel as it is.
 */
export const isCredentialFailure = (channel: Channel, err: unknown): boolean => {
  if (!(err instanceof PermanentChannelError)) return false;
  const code = err.code;
  if (code === 401 || code === 403) return true;
  if (channel === 'whatsapp') return code === 190 || code === 10 || (typeof code === 'number' && code >= 200 && code <= 299);
  if (channel === 'email') return code === 535 || code === 'EAUTH';
  return false;
};

/** The clinic's own driver, marking its channel `error` (the Owner sees *Reconnect*) when its credentials stop working. */
export const markingCredentialFailures = (organization_id: string, channel: Channel, driver: ChannelDriver): ChannelDriver => ({
  ...driver,
  async send(message) {
    try {
      return await driver.send(message);
    } catch (err) {
      if (isCredentialFailure(channel, err)) await channelRepository.markError(organization_id, channel as MessageChannel, (err as Error).message).catch(() => undefined);
      throw err;
    }
  },
});

/**
 * 027 (spec §13 rule 21, §25 P3): the driver that sends THIS organisation's message on a channel — its own connected
 * identity, the platform's, or a refusal. Never another clinic's identity, never a silent fallback to the platform one.
 */
export const driverForOrganization = async (organization_id: string, channel: MessageChannel): Promise<ChannelDriver> => {
  const resolution = await channelService.resolve(organization_id, channel);
  if (resolution.kind === 'unavailable') return platformDriverFor(channel);
  if (resolution.kind === 'not_connected') return refuse(channel);
  if (resolution.kind === 'platform') {
    if (channel === 'email' && !isTest) {
      const fromName = (await channelRepository.organizationName(organization_id)) ?? undefined;
      if (env.EMAIL_PROVIDER === 'smtp') return smtpEmailDriver({ fromName, replyTo: (await channelRepository.organizationReplyTo(organization_id)) ?? undefined });
    }
    return platformDriverFor(channel);
  }
  const { row, credentials } = resolution;
  return markingCredentialFailures(organization_id, channel, ownDriver(channel, row, credentials));
};

const ownDriver = (
  channel: MessageChannel,
  row: Extract<Awaited<ReturnType<typeof channelService.resolve>>, { row: unknown }>['row'],
  credentials: unknown
): ChannelDriver => {
  if (isTest) return memoryDriver(channel, { provider: row.provider, sender: row.sender, marketing_sender: row.marketing_sender, phone_number_id: row.whatsapp_phone_number_id, hint: row.credentials_hint });
  if (channel === 'whatsapp') {
    return metaWhatsAppDriver({ apiUrl: `${GRAPH_HOST}/${env.META_GRAPH_VERSION}`, token: (credentials as MetaCredentials).access_token, phoneNumberId: row.whatsapp_phone_number_id ?? '' });
  }
  if (channel === 'sms') {
    const c = credentials as HttpCredentials;
    return httpSmsDriver({ apiUrl: c.api_url, apiKey: c.api_key, sender: row.sender ?? undefined, marketingSender: row.marketing_sender ?? undefined, guard: true });
  }
  const c = credentials as SmtpCredentials;
  return smtpEmailDriver({ tenant: { host: c.host, port: c.port, user: c.user, password: c.password, from: row.sender ?? c.user ?? '' }, replyTo: row.reply_to ?? undefined });
};

export const isChannelAvailable = (organization_id: string, channel: MessageChannel): Promise<boolean> => channelService.isAvailable(organization_id, channel);
/** 028: the clinic's own channel, or the platform's shared one (the message allowance rules differ). */
export const channelSourceOf = (organization_id: string, channel: MessageChannel): Promise<'own' | 'platform_default'> => channelService.sourceOf(organization_id, channel);
export const channelModes = (organization_id: string) => channelService.modesFor(organization_id);
