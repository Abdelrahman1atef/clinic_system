import { env } from '../../config/env';
import { isTemporaryStatus, postJson } from './post-json';
import { timedCall } from '../log/outbound';
import { PermanentChannelError, TemporaryChannelError, errorText, type ChannelDriver } from './types';

export interface HttpSmsConfig {
  apiUrl: string;
  apiKey: string;
  sender?: string;
  /** 024 (App. B `SMS_MARKETING_SENDER`): the promotional sender name for campaign messages ("-AD" in Saudi Arabia). */
  marketingSender?: string;
  /** 027: a clinic's own gateway address goes through the SSRF-safe client; the platform's env address does not. */
  guard?: boolean;
}

const configFromEnv = (): HttpSmsConfig => ({
  apiUrl: env.SMS_API_URL ?? '',
  apiKey: env.SMS_API_KEY ?? '',
  sender: env.SMS_SENDER,
  marketingSender: env.SMS_MARKETING_SENDER,
});

/** 024 FR-026 (D17): a campaign message goes out under the promotional sender when one is set, else the normal one. */
const senderFor = (config: HttpSmsConfig, marketing: boolean | undefined): string | null =>
  (marketing ? (config.marketingSender || config.sender) : config.sender) ?? null;

/**
 * 023 research R3 (MVP v1.18 §13 rule 21): a generic JSON SMS gateway — `POST SMS_API_URL` with
 * `{ to, message, sender, reference }` and `Authorization: Bearer SMS_API_KEY`; the reply's `id` is kept as the
 * provider message id. Vendor-specific adapters can follow behind the same port.
 */
export const httpSmsDriver = (config: HttpSmsConfig = configFromEnv()): ChannelDriver => ({
  channel: 'sms',
  mode: 'http',
  async send(message) {
    const payload = { to: message.recipient, message: message.body, sender: senderFor(config, message.marketing), reference: message.id };
    const reply = await timedCall('sms_gateway', 'send', () => postJson(config.apiUrl, payload, { Authorization: `Bearer ${config.apiKey}` }, { guard: config.guard }));
    const body = (reply.body ?? {}) as { id?: string | number; message_id?: string | number; error?: string; message?: string };
    if (reply.ok) {
      const id = body.id ?? body.message_id;
      return id !== undefined && id !== null ? { provider_message_id: String(id) } : {};
    }
    const text = errorText([`SMS ${reply.status}`, body.error ?? body.message].filter(Boolean).join(': '));
    if (isTemporaryStatus(reply.status)) throw new TemporaryChannelError(text, reply.status);
    throw new PermanentChannelError(text, reply.status);
  },
});
