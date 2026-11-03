import { nextOpening, windowOf, type WindowSettings } from '../../src/modules/message/message.window';

/** E1 (audit MSG-03): the send windows the worker re-checks - inside they are open, outside the job waits for the next opening. */
const RIYADH: WindowSettings = {
  timezone: 'Asia/Riyadh',
  message_window_start: '08:00',
  message_window_end: '20:00',
  marketing_window_start: '09:00',
  marketing_window_end: '21:00',
};
const at = (iso: string) => new Date(iso);

describe('windowOf', () => {
  it('is the marketing window for a campaign message, the message window for an automatic one and none for a staff message', () => {
    expect(windowOf({ campaign_id: 'c', trigger: null }, RIYADH)).toEqual({ start: '09:00', end: '21:00' });
    expect(windowOf({ campaign_id: null, trigger: 'appointment_reminder_24h' }, RIYADH)).toEqual({ start: '08:00', end: '20:00' });
    expect(windowOf({ campaign_id: null, trigger: null }, RIYADH)).toBeNull();
  });
});

describe('nextOpening', () => {
  const window = { start: '08:00', end: '20:00' };

  it('is null inside the window, the start inclusive and the end exclusive (local time)', () => {
    expect(nextOpening(at('2030-03-10T05:00:00Z'), 'Asia/Riyadh', window)).toBeNull(); // 08:00
    expect(nextOpening(at('2030-03-10T10:00:00Z'), 'Asia/Riyadh', window)).toBeNull(); // 13:00
    expect(nextOpening(at('2030-03-10T16:59:00Z'), 'Asia/Riyadh', window)).toBeNull(); // 19:59
    expect(nextOpening(at('2030-03-10T17:00:00Z'), 'Asia/Riyadh', window)).not.toBeNull(); // 20:00
  });

  it('before the start it is today\'s opening', () => {
    expect(nextOpening(at('2030-03-10T00:30:00Z'), 'Asia/Riyadh', window)).toEqual(at('2030-03-10T05:00:00Z')); // 03:30 -> 08:00 the same day
    expect(nextOpening(at('2030-03-10T04:59:00Z'), 'Asia/Riyadh', window)).toEqual(at('2030-03-10T05:00:00Z'));
  });

  it('after the end it is tomorrow\'s opening', () => {
    expect(nextOpening(at('2030-03-10T17:00:00Z'), 'Asia/Riyadh', window)).toEqual(at('2030-03-11T05:00:00Z'));
    expect(nextOpening(at('2030-03-10T22:30:00Z'), 'Asia/Riyadh', window)).toEqual(at('2030-03-11T05:00:00Z')); // 01:30 on the 11th local -> 08:00 the same local day
  });

  it('reads the clinic\'s own time zone, not the server\'s', () => {
    // 22:30Z is 01:30 on the 11th in Riyadh, but 17:30 on the 10th in New York (inside a 08:00-20:00 window there).
    expect(nextOpening(at('2030-03-10T22:30:00Z'), 'America/New_York', window)).toBeNull();
    expect(nextOpening(at('2030-03-10T22:30:00Z'), 'Asia/Riyadh', window)).not.toBeNull();
  });
});
