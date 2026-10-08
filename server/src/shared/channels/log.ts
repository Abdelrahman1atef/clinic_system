import { logger } from '../../config/logger';
import type { Channel, ChannelDriver } from './types';

/**
 * 023 research R3 (MVP v1.18 §13 rule 21, §22 step 6 "or logs it"): development — the message is accepted (marked
 * sent by the worker) and written to the server log, nothing leaves the machine.
 */
export const logDriver = (channel: Channel): ChannelDriver => ({
  channel,
  mode: 'log',
  async send(message) {
    const preview = message.body.length > 80 ? `${message.body.slice(0, 80)}…` : message.body;
    logger.info(`[message] ${channel} → ${message.recipient}: ${preview}`, { message_id: message.id });
    return { provider_message_id: `log-${message.id}` };
  },
});
