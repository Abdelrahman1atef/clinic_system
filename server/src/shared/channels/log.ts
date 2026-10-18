import { logEvent } from '../log/events';
import type { OutboundTarget } from '../log/outbound';
import type { Channel, ChannelDriver } from './types';

const TARGET_OF: Record<Channel, OutboundTarget> = { whatsapp: 'whatsapp', sms: 'sms_gateway', email: 'smtp' };

/**
 * 023 research R3 (MVP v1.18 §13 rule 21, §22 step 6 "or logs it"): development — the message is accepted (marked
 * sent by the worker) and written to the server log, nothing leaves the machine.
 *
 * 029 (FR-015): fixes the 2026-10-18 leak — the line used to build its message from the recipient and a text
 * preview (`shared/channels/log.ts:13`); it now carries only the message id, the channel and the text's length.
 */
export const logDriver = (channel: Channel): ChannelDriver => ({
  channel,
  mode: 'log',
  async send(message) {
    logEvent('outbound.call', { target: TARGET_OF[channel], operation: 'send', outcome: 'ok', ms: 0, message_id: message.id, length: message.body.length, channel });
    return { provider_message_id: `log-${message.id}` };
  },
});
