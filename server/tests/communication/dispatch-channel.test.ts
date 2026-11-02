import { channelOfMessage, rememberChannel } from '../../src/modules/message/message.queue';

/** Finish plan D2: `message.dispatch.failed` names the message's channel (it used to log `unknown` for every failure). */
describe('the channel a failed dispatch logs', () => {
  it('is the channel the worker saw for that message, and unknown for one it never loaded', () => {
    rememberChannel('msg-1', 'sms');
    expect(channelOfMessage('msg-1')).toBe('sms');
    expect(channelOfMessage('msg-never')).toBe('unknown');
  });

  it('is bounded - the oldest entries go first', () => {
    for (let i = 0; i < 1100; i += 1) rememberChannel(`bulk-${i}`, 'whatsapp');
    expect(channelOfMessage('bulk-0')).toBe('unknown');
    expect(channelOfMessage('bulk-1099')).toBe('whatsapp');
  });
});
