import { NATIVE_PARAMS, NOT_NATIVE_PARAMS, nativeEnvelope, nativeParams, nativeRender } from '../../src/shared/notification-native';
import { NOTIFICATION_EVENTS } from '../../src/modules/notification/notification.constants';

/**
 * 079 WP-14 T092-02 (#826): what a notification may show outside the session.
 *
 * Two properties, and neither is "the current listener's patient name is redacted" - that is one string on one day:
 *
 *  - **the function fails closed**: an unrecognised parameter is dropped before interpolation, so a listener that adds `patient_nickname` tomorrow
 *    cannot leak it whether or not anyone classifies it;
 *  - **every event is covered by construction**: `NOTIFICATION_EVENTS` is a `Record` over an exhaustive union, so a new activity, bill or campaign
 *    kind is a compile error until its keys are registered, and this test walks that registry rather than a list in the file.
 *
 * A source scan was tried here first and removed: it was blind to shorthand (`params: { patient, user }`), it went red on a colon inside a free-text
 * value for the wrong reason, and its file list was hardcoded so a new listener was never scanned. A false floor is worse than no floor - the first
 * person who hits a false red deletes the test.
 */
const SENTINEL_NAME = 'Zxq Patientname';
const SENTINEL_AR = 'زكف المريض';
const SENTINEL_PHONE = '+201000009999';


const everyKey = Object.values(NOTIFICATION_EVENTS);

describe('a native surface shows no patient (#826)', () => {
  it('renders every event without the patient, the phone or the free-text reason, even when the row carries them', () => {
    const params = {
      patient: { name: SENTINEL_NAME, name_ar: SENTINEL_AR },
      user: SENTINEL_NAME,
      reason: `allergic to penicillin - ${SENTINEL_NAME}`,
      name: SENTINEL_NAME,
      phone: SENTINEL_PHONE,
      count: 3,
      date: '2026-12-26',
      time: '10:00',
    };

    expect(everyKey.length).toBeGreaterThanOrEqual(28);
    for (const keys of everyKey) {
      const rendered = nativeRender(
        { title_key: keys.title_key, body_key: keys.body_key, params, action_url: '/appointments?date=2026-12-26', id: 'n1', event_key: 'k1' },
        // A render that interpolates everything it is handed - the worst case, so the redaction is what is being tested, not the catalogue.
        (_key, values) => JSON.stringify(values)
      );
      const shown = `${rendered.title} ${rendered.body}`;
      expect({ event: keys.body_key, leaks: [SENTINEL_NAME, SENTINEL_AR, SENTINEL_PHONE, 'penicillin'].filter((v) => shown.includes(v)) })
        .toEqual({ event: keys.body_key, leaks: [] });
      // The values that name nobody still reach the surface: redaction must not empty the notification.
      expect(shown).toContain('2026-12-26');
      expect(shown).toContain('3');
    }
  });


  it('fails closed: a parameter it does not recognise is dropped, not passed through', () => {
    // The key a future listener would add without thinking about the lock screen.
    expect(nativeParams({ count: 2, patient_nickname: SENTINEL_NAME, appointment_note: SENTINEL_NAME })).toEqual({ count: 2 });
  });

});

/**
 * 079 WP-14 T092-04: the contract a native surface consumes, asserted as a shape rather than described.
 *
 * The envelope is the thing T093 is written against, so the case is about what it *cannot* carry: five keys per notification and two on the envelope,
 * no others, `params` not among them, and the unread count on the envelope rather than repeated per item.
 */
describe('the native contract (079 WP-14 T092-04)', () => {
  it('hands a surface five fields per notification and the unread count once, and never the raw params', () => {
    const row = {
      id: 'n1', event_key: 'appointment:a1', title_key: 'notification.appointment_created.title',
      body_key: 'notification.appointment_created.body', action_url: '/appointments?date=2026-12-26',
      params: { patient: { name: SENTINEL_NAME, name_ar: SENTINEL_AR }, date: '2026-12-26', time: '10:00', count: 2 },
    };

    const envelope = nativeEnvelope([row], 3, (key, params) => `${key}:${Object.keys(params).sort().join(',')}`);

    expect(Object.keys(envelope).sort()).toEqual(['items', 'unread_count']);
    expect(envelope.unread_count).toBe(3);
    expect(Object.keys(envelope.items[0]).sort()).toEqual(['action_url', 'body', 'event_key', 'id', 'title']);
    // The two rendered strings are the proof that the raw values did not travel: they name the keys they were given, and `patient` is not one.
    expect(envelope.items[0].body).toBe('notification.appointment_created.body:count,date,time');
    expect(JSON.stringify(envelope)).not.toContain(SENTINEL_NAME);
  });
});
