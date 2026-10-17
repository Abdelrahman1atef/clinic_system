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
      if (env.EMAIL_PROVIDER === 'smtp') return smtpEmailDriver({ fromName });
    }
    return platformDriverFor(channel);
  }
  const { row, credentials } = resolution;
  if (isTest) return memoryDriver(channel, { provider: row.provider, sender: row.sender, phone_number_id: row.whatsapp_phone_number_id, hint: row.credentials_hint });
  if (channel === 'whatsapp') {
    return metaWhatsAppDriver({ apiUrl: `${GRAPH_HOST}/${env.META_GRAPH_VERSION}`, token: (credentials as MetaCredentials).access_token, phoneNumberId: row.whatsapp_phone_number_id ?? '' });
  }
  if (channel === 'sms') {
    const c = credentials as HttpCredentials;
    return httpSmsDriver({ apiUrl: c.api_url, apiKey: c.api_key, sender: row.sender ?? undefined, guard: true });
  }
  const c = credentials as SmtpCredentials;
  return smtpEmailDriver({ tenant: { host: c.host, port: c.port, user: c.user, password: c.password, from: row.sender ?? c.user ?? '' }, replyTo: row.reply_to ?? undefined });
};

export const isChannelAvailable = (organization_id: string, channel: MessageChannel): Promise<boolean> => channelService.isAvailable(organization_id, channel);
/** 028: the clinic's own channel, or the platform's shared one (the message allowance rules differ). */
export const channelSourceOf = (organization_id: string, channel: MessageChannel): Promise<'own' | 'platform_default'> => channelService.sourceOf(organization_id, channel);
export const channelModes = (organization_id: string) => channelService.modesFor(organization_id);
