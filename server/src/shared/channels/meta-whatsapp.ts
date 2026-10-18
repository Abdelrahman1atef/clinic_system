import { env } from '../../config/env';
import { isTemporaryStatus, postJson } from './post-json';
import { timedCall } from '../log/outbound';
import { PermanentChannelError, TemporaryChannelError, errorText, type ChannelDriver, type OutgoingMessage } from './types';

export interface MetaWhatsAppConfig {
  apiUrl: string;
  token: string;
  phoneNumberId: string;
}

/**
 * Meta error codes that mean "later" even when the HTTP status says 400: throughput / spam / pair rate limits
 * (research R3). Every other error with a 4xx status — e.g. 131026 *message undeliverable* — is permanent.
 */
export const TEMPORARY_META_CODES: readonly number[] = [130429, 131048, 131056];

const configFromEnv = (): MetaWhatsAppConfig => ({
  apiUrl: env.WHATSAPP_API_URL,
  token: env.WHATSAPP_API_TOKEN ?? '',
  phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID ?? '',
});

/** The Cloud API takes the number as digits with the country code (`966500000001`), no `+`. */
const toWhatsAppId = (recipient: string) => recipient.replace(/\D/g, '');

/** Rule 21: an approved template with its body parameters in order, otherwise plain text. */
export const whatsAppPayload = (message: OutgoingMessage): Record<string, unknown> => {
  const base = { messaging_product: 'whatsapp', recipient_type: 'individual', to: toWhatsAppId(message.recipient) };
  const template = message.whatsapp_template;
  if (template) {
    return {
      ...base,
      type: 'template',
      template: {
        name: template.name,
        language: { code: message.language },
        components: template.parameters.length
          ? [{ type: 'body', parameters: template.parameters.map((text) => ({ type: 'text', text })) }]
          : [],
      },
    };
  }
  return { ...base, type: 'text', text: { preview_url: false, body: message.body } };
};

interface MetaError {
  code?: number;
  message?: string;
  error_data?: { details?: string };
}

/** 023 research R3: WhatsApp Business Cloud API — `POST {api}/{phone number id}/messages` with a bearer token. */
export const metaWhatsAppDriver = (config: MetaWhatsAppConfig = configFromEnv()): ChannelDriver => ({
  channel: 'whatsapp',
  mode: 'meta',
  async send(message) {
    const url = `${config.apiUrl.replace(/\/+$/, '')}/${config.phoneNumberId}/messages`;
    const reply = await timedCall('whatsapp', 'send', () => postJson(url, whatsAppPayload(message), { Authorization: `Bearer ${config.token}` }));
    const body = (reply.body ?? {}) as { messages?: { id?: string }[]; error?: MetaError };
    if (reply.ok) {
      const id = body.messages?.[0]?.id;
      return id ? { provider_message_id: id } : {};
    }
    const error = body.error ?? {};
    const text = errorText(
      [`WhatsApp ${error.code ?? reply.status}`, error.message, error.error_data?.details].filter(Boolean).join(': ')
    );
    if ((error.code !== undefined && TEMPORARY_META_CODES.includes(error.code)) || isTemporaryStatus(reply.status)) {
      throw new TemporaryChannelError(text, error.code ?? reply.status);
    }
    throw new PermanentChannelError(text, error.code ?? reply.status);
  },
});
