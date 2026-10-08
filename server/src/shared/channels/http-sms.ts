import { env } from '../../config/env';
import { isTemporaryStatus, postJson } from './post-json';
import { PermanentChannelError, TemporaryChannelError, errorText, type ChannelDriver } from './types';

export interface HttpSmsConfig {
  apiUrl: string;
  apiKey: string;
  sender?: string;
}

const configFromEnv = (): HttpSmsConfig => ({ apiUrl: env.SMS_API_URL ?? '', apiKey: env.SMS_API_KEY ?? '', sender: env.SMS_SENDER });

/**
 * 023 research R3 (MVP v1.18 §13 rule 21): a generic JSON SMS gateway — `POST SMS_API_URL` with
 * `{ to, message, sender, reference }` and `Authorization: Bearer SMS_API_KEY`; the reply's `id` is kept as the
 * provider message id. Vendor-specific adapters can follow behind the same port.
 */
export const httpSmsDriver = (config: HttpSmsConfig = configFromEnv()): ChannelDriver => ({
  channel: 'sms',
  mode: 'http',
  async send(message) {
    const payload = { to: message.recipient, message: message.body, sender: config.sender ?? null, reference: message.id };
    const reply = await postJson(config.apiUrl, payload, { Authorization: `Bearer ${config.apiKey}` });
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
