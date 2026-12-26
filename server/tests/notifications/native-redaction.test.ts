import fs from 'fs';
import path from 'path';
import { NATIVE_PARAMS, NOT_NATIVE_PARAMS, nativeParams, nativeRender } from '../../src/shared/notification-native';
import {
  APPOINTMENT_KEYS, BULK_KEYS, CAMPAIGN_CANCELLED_KEYS, CAMPAIGN_COMPLETED_KEYS, FAILED_SUMMARY_KEYS, MESSAGE_FAILED_KEYS,
} from '../../src/modules/notification/notification.constants';

/**
 * 079 WP-14 T092-02 (#826): what a notification may show outside the session.
 *
 * The two cases that matter are not "the current listener's patient name is redacted" - that is one string on one day. They are: an unrecognised
 * parameter is **dropped** (the function fails closed), and a listener that adds a patient-bearing parameter and classifies it nowhere **fails this
 * suite**. The second one is written by reading the listeners' own source, because a registry that a new listener does not have to touch is a
 * registry that stops being true.
 */
const SENTINEL_NAME = 'Zxq Patientname';
const SENTINEL_AR = 'زكف المريض';
const SENTINEL_PHONE = '+201000009999';


/** The `{ ... }` after each `params:` in `source`, brace-balanced so a nested object does not end the match early. */
const paramObjects = (source: string): string[] => {
  const found: string[] = [];
  for (const start of source.matchAll(/params:\s*\{/g)) {
    let depth = 0;
    const from = (start.index ?? 0) + start[0].length - 1;
    for (let i = from; i < source.length; i += 1) {
      if (source[i] === '{') depth += 1;
      else if (source[i] === '}') {
        depth -= 1;
        if (depth === 0) {
          found.push(source.slice(from + 1, i));
          break;
        }
      }
    }
  }
  return found;
};

const everyKey = [
  ...Object.values(APPOINTMENT_KEYS),
  ...Object.values(BULK_KEYS),
  MESSAGE_FAILED_KEYS, FAILED_SUMMARY_KEYS, CAMPAIGN_COMPLETED_KEYS, CAMPAIGN_CANCELLED_KEYS,
];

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

  it('every parameter the listeners write is either native-safe or classified with a reason', () => {
    // Read the listeners themselves: a parameter added there and classified nowhere fails here, which is the only version of this test that
    // survives the next person who writes a listener.
    const dir = path.resolve(__dirname, '../../src/modules/notification');
    const files = ['notification.listeners.ts', 'notification.bills.ts', 'notification.activity.ts'];
    const seen = new Map<string, string[]>();

    for (const file of files) {
      const source = fs.readFileSync(path.join(dir, file), 'utf8');
      for (const body of paramObjects(source)) {
        // Top-level keys only: a nested `{ name, name_ar }` inside `patient` belongs to the key that holds it, which is why the object is
        // brace-balanced before its keys are read rather than matched with a regular expression that guesses where it ends.
        for (const key of body.matchAll(/(?:^|[,{\s])([a-z_][a-z0-9_]*)\s*:/g)) {
          const name = key[1];
          seen.set(name, [...(seen.get(name) ?? []), file]);
        }
      }
    }

    const unclassified = [...seen.keys()].filter((key) => !NATIVE_PARAMS.has(key) && !(key in NOT_NATIVE_PARAMS));
    expect(unclassified).toEqual([]);
    // And the check has teeth: the listeners do write parameters, so an empty scan cannot pass it.
    expect(seen.size).toBeGreaterThan(3);
  });
});
