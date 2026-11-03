import { PermanentChannelError, TemporaryChannelError, type Channel, type ChannelDriver, type OutgoingMessage } from './types';

/**
 * 023 research R3: the driver every test uses (`driverFor` under `isTest`) — nothing reaches a provider. Accepted
 * messages land in `sentMessages`; `failNext` scripts the next send of a channel to fail.
 */
export const sentMessages: OutgoingMessage[] = [];

type ScriptedFailure = { kind: 'temporary' | 'permanent'; message: string; code?: string | number };
const scripted: Record<Channel, ScriptedFailure[]> = { whatsapp: [], sms: [], email: [] };

/** The next send on `channel` throws a Temporary- or PermanentChannelError with this text (queued: call it twice for two). */
export const failNext = (channel: Channel, kind: 'temporary' | 'permanent', message = `scripted ${kind} failure`, code?: string | number): void => {
  scripted[channel].push({ kind, message, ...(code === undefined ? {} : { code }) });
};

/** Empties the outbox and drops any scripted failure. */
export const resetChannels = (): void => {
  sentMessages.length = 0;
  sentIdentity.clear();
  for (const channel of Object.keys(scripted) as Channel[]) scripted[channel].length = 0;
};

/** 027: which identity a test message went out under (message id -> the tenant config the driver was built from; absent = platform). */
export const sentIdentity = new Map<string, Record<string, unknown>>();

export const memoryDriver = (channel: Channel, identity?: Record<string, unknown>): ChannelDriver => ({
  channel,
  mode: 'memory',
  async send(message) {
    const failure = scripted[channel].shift();
    if (failure) {
      const code = failure.code ?? 'scripted';
      throw failure.kind === 'temporary' ? new TemporaryChannelError(failure.message, code) : new PermanentChannelError(failure.message, code);
    }
    sentMessages.push(message);
    if (identity) sentIdentity.set(message.id, identity);
    return { provider_message_id: `mem-${message.id}` };
  },
});
