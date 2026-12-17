import { check, view, type CustodyRow } from '../../src/modules/backup-key/backup-key.rules';

/**
 * T038-02 (079 WP-05): the custody rules, argued directly - no database, no Prisma.
 *
 * Two things are being pinned. First, a change of custody needs two different named people: the same person twice is one person, and a change that
 * does not name what it replaced cannot be reviewed later. Second, the view keeps what the installation proved apart from what the clinic says,
 * because a screen that shows an attested fact as a checked one is the defect the split exists to prevent.
 */
const base = { recorded_by: 'Owner', recipient: 'age1recipient' } as const;

const row = (over: Partial<CustodyRow & { recorded_at: Date }> = {}): CustodyRow & { recorded_at: Date } => ({
  kind: 'established',
  recipient: 'age1recipient',
  previous_recipient: null,
  approver_one: null,
  approver_two: null,
  reason: null,
  proven_recipient_matches_env: true,
  proven_drill_at: null,
  attested_second_copy: null,
  attested_second_copy_place: null,
  attested_holder_primary: null,
  attested_holder_second: null,
  attested_checked_at: null,
  recorded_at: new Date('2026-12-17T09:00:00Z'),
  ...over,
});

describe('a change of custody needs two people', () => {
  it('refuses one approver', () => {
    expect(check({ ...base, kind: 'change', previous_recipient: 'age1old', approver_one: 'Dr A' })).toBe('approvers-required');
  });

  it('refuses the same person twice, whatever the case', () => {
    expect(check({ ...base, kind: 'change', previous_recipient: 'age1old', approver_one: 'Dr A', approver_two: 'dr a' })).toBe(
      'approvers-must-differ',
    );
  });

  it('refuses a change that does not say what it replaced', () => {
    expect(check({ ...base, kind: 'change', approver_one: 'Dr A', approver_two: 'Dr B' })).toBe('previous-recipient-required');
  });

  it('accepts two different approvers naming the key they replace', () => {
    expect(check({ ...base, kind: 'change', previous_recipient: 'age1old', approver_one: 'Dr A', approver_two: 'Dr B' })).toBeNull();
  });
});

describe('the other kinds say what they are', () => {
  it('a drill carries when the recovery was performed', () => {
    expect(check({ ...base, kind: 'drill' })).toBe('drill-time-required');
    expect(check({ ...base, kind: 'drill', proven_drill_at: new Date('2026-12-17T09:00:00Z') })).toBeNull();
  });

  it('losing every copy carries a reason', () => {
    expect(check({ ...base, kind: 'lost' })).toBe('reason-required');
    expect(check({ ...base, kind: 'lost', reason: 'both sticks destroyed in a fire' })).toBeNull();
  });

  it('always needs who recorded it and which recipient', () => {
    expect(check({ ...base, recorded_by: ' ', kind: 'established' })).toBe('recorded-by-required');
    expect(check({ ...base, recipient: '', kind: 'established' })).toBe('recipient-required');
  });
});

describe('what the installation proved stays apart from what the clinic says', () => {
  it('is unverified until a recovery has actually been performed', () => {
    const current = view([row({ attested_second_copy: true, attested_second_copy_place: 'safe' })]);
    expect(current.state).toBe('unverified');
    // The attested facts are still reported, in their own place.
    expect(current.attested.second_copy).toBe(true);
    expect(current.proven.recovery_performed_at).toBeNull();
  });

  it('is held once a drill row exists', () => {
    const current = view([row({ kind: 'drill', proven_drill_at: new Date('2026-12-17T10:00:00Z') }), row()]);
    expect(current.state).toBe('held');
    expect(current.proven.recovery_performed_at).toBe('2026-12-17T10:00:00.000Z');
  });

  it('is lost when the newest row says so, whatever came before', () => {
    const current = view([row({ kind: 'lost', reason: 'both copies destroyed' }), row({ kind: 'drill', proven_drill_at: new Date() })]);
    expect(current.state).toBe('lost');
    expect(current.lost_reason).toBe('both copies destroyed');
  });

  it('reports an unchecked recipient as null, not as a no', () => {
    const current = view([row({ proven_recipient_matches_env: null })]);
    expect(current.proven.recipient_matches_backup_env).toBeNull();
  });
});
