import { env, isTest, type EmailProvider, type SmsProvider, type WhatsAppProvider } from '../../config/env';
import { httpSmsDriver } from './http-sms';
import { logDriver } from './log';
import { memoryDriver } from './memory';
import { metaWhatsAppDriver } from './meta-whatsapp';
import { smtpEmailDriver } from './smtp-email';
import { PermanentChannelError, type Channel, type ChannelDriver } from './types';

export * from './types';
export { sentMessages, sentIdentity, resetChannels, failNext } from './memory';
export { CHANNEL_TIMEOUT_MS } from './post-json';

/** The fail reason a message gets on a channel that is not set up (data-model *Failure keys*). */
export const CHANNEL_UNAVAILABLE = 'message.fail.channel_unavailable';

export interface ChannelModes {
  whatsapp: WhatsAppProvider;
  sms: SmsProvider;
  email: EmailProvider;
}

/**
 * 023 (MVP v1.18 §13 rules 14 and 21): how each channel is set up on this server, read at call time (a test may
 * change `env`). `none` = unavailable — automation skips the channel and the admin page says *Not set up*.
 */
export const channelModes = (): ChannelModes => ({
  whatsapp: env.WHATSAPP_PROVIDER,
  sms: env.SMS_PROVIDER,
  email: env.EMAIL_PROVIDER,
});

export const isChannelAvailable = (channel: Channel): boolean => channelModes()[channel] !== 'none';

/** A channel that is not set up refuses every message — permanently (no retry can help). */
const noneDriver = (channel: Channel): ChannelDriver => ({
  channel,
  mode: 'none',
  async send() {
    throw new PermanentChannelError(CHANNEL_UNAVAILABLE, 'none');
  },
});

/**
 * The driver for a channel: `none` when the channel is not set up; under test the memory driver for every channel
 * that is (nothing ever reaches a provider); otherwise the log driver or the configured provider.
 */
export const driverFor = (channel: Channel): ChannelDriver => {
  const mode = channelModes()[channel];
  if (mode === 'none') return noneDriver(channel);
  if (isTest) return memoryDriver(channel);
  if (mode === 'log') return logDriver(channel);
  switch (channel) {
    case 'whatsapp':
      return metaWhatsAppDriver();
    case 'sms':
      return httpSmsDriver();
    case 'email':
      return smtpEmailDriver();
  }
};
