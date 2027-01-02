import { LICENCE_KEYS, NON_SWITCHABLE_TYPES, NOTIFICATION_TYPES, licenceUrl } from '../../src/modules/notification/notification.constants';
import { chooseRecipients } from '../../src/shared/licence/licence.recipients.rules';
import { notifyLicenceWarning } from '../../src/shared/licence/licence.notify';
import type { LicenceAssessment } from '../../src/shared/licence/licence.rules';

/**
 * 079 (licence): the Owner is told, once per window, in words that do not frighten them.
 *
 * The rule this serves is "a clear warning with a known period, never a silent cut", so the cases are: who hears it, that it can never be silenced,
 * that it names the date and the one thing to do, and that a clinic with nobody to warn says so out loud instead of failing quietly.
 */

const assessment: LicenceAssessment = {
  state: 'warning',
  gates: { clinicalUse: true, localBackup: true, updates: true, cloudBackup: true },
  daysRemaining: 21,
  warning: 'advance',
  evaluatedAt: '2027-12-11T00:00:00.000Z',
  reason: "this installation's paid period ends on 2028-01-01T23:59:59.999Z (21 days left).",
};

describe('who hears that the paid period is ending', () => {
  it('is the Owner when the organisation has one', () => {
    expect(chooseRecipients([{ user_id: 'u-owner', is_owner: true }, { user_id: 'u-manager', is_owner: false }])).toEqual({ path: 'owner', user_ids: ['u-owner'] });
  });

  it('is everyone who may write the organisation when no Owner role is filled', () => {
    expect(chooseRecipients([{ user_id: 'u-a', is_owner: false }, { user_id: 'u-b', is_owner: false }])).toEqual({ path: 'managers', user_ids: ['u-a', 'u-b'] });
  });

  it('is nobody, said out loud, when the organisation has no active member at all', () => {
    expect(chooseRecipients([])).toEqual({ path: 'none', user_ids: [] });
  });
});

describe('the warning itself', () => {
  const deps = (recipients: { path: 'owner' | 'managers' | 'none'; user_ids: string[] }) => {
    const sent: Array<{ user_ids: readonly string[]; input: { organization_id: string; warning: 'advance' | 'final'; paid_through: string; days: number } }> = [];
    const lines: string[] = [];
    return {
      sent,
      lines,
      deps: {
        recipients: async () => recipients,
        notify: async (user_ids: readonly string[], input: { organization_id: string; warning: 'advance' | 'final'; paid_through: string; days: number }) => {
          sent.push({ user_ids, input });
          return user_ids.length;
        },
        logger: (line: string) => lines.push(line),
      },
    };
  };

  it('goes to the Owner with the date and the days left, and reports which path it took', async () => {
    const harness = deps({ path: 'owner', user_ids: ['u-owner'] });
    const outcome = await notifyLicenceWarning({ organization_id: 'org-1', assessment, paidThrough: '2028-01-01T23:59:59.999Z', warning: 'advance' }, harness.deps);
    expect(outcome).toEqual({ path: 'owner', delivered: 1 });
    expect(harness.sent[0].input).toEqual({ organization_id: 'org-1', warning: 'advance', paid_through: '2028-01-01T23:59:59.999Z', days: 21 });
    expect(harness.lines[0]).toContain('owner');
    expect(harness.lines[0]).toContain('1 recipient');
  });

  it('says so when the fallback was used, because four people reached is not the same fact as an Owner found', async () => {
    const harness = deps({ path: 'managers', user_ids: ['u-a', 'u-b', 'u-c', 'u-d'] });
    const outcome = await notifyLicenceWarning({ organization_id: 'org-1', assessment, paidThrough: '2028-01-01T23:59:59.999Z', warning: 'final' }, harness.deps);
    expect(outcome.path).toBe('managers');
    expect(harness.lines[0]).toContain('managers');
    expect(harness.lines[0]).toContain('4 recipients');
  });

  it('never fails silently when there is nobody to tell', async () => {
    const harness = deps({ path: 'none', user_ids: [] });
    const outcome = await notifyLicenceWarning({ organization_id: 'org-1', assessment, paidThrough: '2028-01-01T23:59:59.999Z', warning: 'advance' }, harness.deps);
    expect(outcome).toEqual({ path: 'none', delivered: 0 });
    expect(harness.sent).toHaveLength(0);
    expect(harness.lines[0]).toContain('nobody');
  });
});

describe('the notification type', () => {
  it('is a type of its own, and one a clinic cannot silence', () => {
    expect(NOTIFICATION_TYPES).toContain('licence');
    // A new type inherits "switchable", so this is the assertion that keeps the warning from being silenced by a preference.
    expect(NON_SWITCHABLE_TYPES).toContain('licence');
  });

  it('carries the two windows and sends the reader to the one screen that can fix it', () => {
    expect(LICENCE_KEYS.advance.title_key).toBe('notification.licence_advance.title');
    expect(LICENCE_KEYS.final.body_key).toBe('notification.licence_final.body');
    expect(licenceUrl()).toBe('/settings/licence');
  });
});
