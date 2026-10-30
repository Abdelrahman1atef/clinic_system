import { arrivalCategoryFor, type ArrivalEntry, type VisitCategory } from '../../src/shared/visit-category';

/**
 * 054 (MVP v1.54 §9 rule 23, spec FR-001–FR-005, SC-001–SC-004a): the visit category over ARRIVALS — the paid arrival anchors the
 * window, the owner's window / allowance decide the rest, treatment sessions never use the allowance, and an anchor keeps the policy
 * of its own day.
 */
const DOCTOR = 'doctor-1';
const OTHER = 'doctor-2';

let n = 0;
const arrival = (day: string, category: VisitCategory, extra: Partial<ArrivalEntry> = {}): ArrivalEntry => {
  n += 1;
  return {
    id: `a${n}`,
    provider_id: DOCTOR,
    day,
    at: `${day}T09:00:00.000Z`,
    category,
    has_procedures: false,
    case_closed: false,
    window_days_snapshot: null,
    free_follow_ups_snapshot: null,
    ...extra,
  };
};

const decide = (day: string, entries: ArrivalEntry[], policy: { windowDays: number; freeFollowUps: number | null }, provider = DOCTOR) =>
  arrivalCategoryFor({ provider_id: provider, day, entries, ...policy });

/** Replays arrivals on the given days one after the other, each decided from the ones before it (as the check-in does). */
const replay = (days: string[], policy: { windowDays: number; freeFollowUps: number | null }, treatment: string[] = []) => {
  const entries: ArrivalEntry[] = [];
  const answers: VisitCategory[] = [];
  for (const day of days) {
    const result = decide(day, entries, policy);
    answers.push(result.category);
    entries.push(
      arrival(day, result.category, {
        has_procedures: treatment.includes(day),
        window_days_snapshot: result.category === 'new_consultation' ? result.policy.window_days : null,
        free_follow_ups_snapshot: result.category === 'new_consultation' ? result.policy.free_follow_ups : null,
      })
    );
  }
  return answers;
};

describe('arrival category (054)', () => {
  it('SC-001: Farida — 24-10 paid (the visit never opened), 27-10, 29-10 with 14 days / no limit → new, follow-up, follow-up', () => {
    expect(replay(['2026-10-24', '2026-10-27', '2026-10-29'], { windowDays: 14, freeFollowUps: null })).toEqual(['new_consultation', 'follow_up', 'follow_up']);
  });

  it('SC-002: 30 days / 2 follow-ups — day 0, 15, 30, 31, 40 → new, follow-up, follow-up, new, follow-up (day 31 starts a new window)', () => {
    expect(replay(['2026-10-01', '2026-10-16', '2026-10-31', '2026-11-01', '2026-11-10'], { windowDays: 30, freeFollowUps: 2 })).toEqual([
      'new_consultation', 'follow_up', 'follow_up', 'new_consultation', 'follow_up',
    ]);
  });

  it('US3: 14 days — day 0 paid, day 14 still free, day 15 a new consultation', () => {
    expect(replay(['2026-10-01', '2026-10-15'], { windowDays: 14, freeFollowUps: null })).toEqual(['new_consultation', 'follow_up']);
    expect(replay(['2026-10-01', '2026-10-16'], { windowDays: 14, freeFollowUps: null })).toEqual(['new_consultation', 'new_consultation']);
  });

  it('US4 / rule 24: a closed case ends the window early', () => {
    const entries = [arrival('2026-10-01', 'new_consultation'), arrival('2026-10-03', 'follow_up', { case_closed: true })];
    const answer = decide('2026-10-05', entries, { windowDays: 14, freeFollowUps: null });
    expect(answer.category).toBe('new_consultation');
    expect(answer.basis).toMatchObject({ reason: 'case_closed', anchor: { date: '2026-10-01' } });
  });

  it('SC-004a (the owner document §5.1): new, two treatment sessions, a check-up, a second check-up with 14 days / 1 follow-up', () => {
    const days = ['2026-11-01', '2026-11-04', '2026-11-08', '2026-11-10', '2026-11-12'];
    expect(replay(days, { windowDays: 14, freeFollowUps: 1 }, ['2026-11-04', '2026-11-08'])).toEqual([
      'new_consultation', 'follow_up', 'follow_up', 'follow_up', 'new_consultation',
    ]);
  });

  it('FU-005: the policy changed after the anchor does not move its window or count', () => {
    const anchor = arrival('2026-11-01', 'new_consultation', { window_days_snapshot: 14, free_follow_ups_snapshot: 1 });
    // Today the clinic says 10 days / 1: the 14-day anchor still covers day 13…
    expect(decide('2026-11-14', [anchor], { windowDays: 10, freeFollowUps: 1 }).category).toBe('follow_up');
    // …and a stricter count today does not shorten a no-limit anchor.
    const open = arrival('2026-11-01', 'new_consultation', { window_days_snapshot: 30, free_follow_ups_snapshot: null });
    const seen = [open, arrival('2026-11-02', 'follow_up'), arrival('2026-11-03', 'follow_up')];
    expect(decide('2026-11-04', seen, { windowDays: 30, freeFollowUps: 1 }).category).toBe('follow_up');
  });

  it('an anchor made before the policy was snapshotted uses the clinic\'s current window and count', () => {
    const old = arrival('2026-11-01', 'new_consultation');
    expect(decide('2026-11-09', [old], { windowDays: 7, freeFollowUps: null }).basis.reason).toBe('window_passed');
    expect(decide('2026-11-09', [old], { windowDays: 14, freeFollowUps: null }).category).toBe('follow_up');
  });

  it('FR-005: the basis names the anchor, the day the window ends and how many follow-ups are used', () => {
    const anchor = arrival('2026-10-24', 'new_consultation', { window_days_snapshot: 14, free_follow_ups_snapshot: 2 });
    const used = arrival('2026-10-27', 'follow_up');
    const answer = decide('2026-10-29', [anchor, used], { windowDays: 14, freeFollowUps: 2 });
    expect(answer.basis).toEqual({
      reason: 'in_window',
      anchor: { id: anchor.id, date: '2026-10-24', provider_id: DOCTOR },
      window_ends_on: '2026-11-07',
      used: 1,
      allowed: 2,
    });
    expect(answer.follow_ups_since).toBe(1);
    const spent = decide('2026-10-30', [anchor, used, arrival('2026-10-29', 'follow_up')], { windowDays: 14, freeFollowUps: 2 });
    expect(spent.basis).toMatchObject({ reason: 'allowance_used', used: 2, allowed: 2 });
  });

  it('no arrival at all is a first visit; another doctor\'s arrivals never anchor', () => {
    expect(decide('2026-10-29', [], { windowDays: 14, freeFollowUps: null }).basis).toMatchObject({ reason: 'first_visit', anchor: null });
    const theirs = [arrival('2026-10-27', 'new_consultation', { provider_id: OTHER })];
    expect(decide('2026-10-29', theirs, { windowDays: 14, freeFollowUps: null }).category).toBe('new_consultation');
    expect(decide('2026-10-29', theirs, { windowDays: 14, freeFollowUps: null }, OTHER).category).toBe('follow_up');
  });

  it('056: treatment sessions never anchor or use the allowance, but a case closed on one still ends the window', () => {
    const anchor = arrival('2026-10-27', 'new_consultation', { window_days_snapshot: 14, free_follow_ups_snapshot: 1 });
    const session = arrival('2026-10-28', 'treatment_session');
    expect(decide('2026-10-29', [anchor, session], { windowDays: 14, freeFollowUps: 1 }).category).toBe('follow_up');
    expect(decide('2026-10-29', [session], { windowDays: 14, freeFollowUps: 1 }).category).toBe('new_consultation');
    const closed = arrival('2026-10-28', 'treatment_session', { case_closed: true });
    expect(decide('2026-10-29', [anchor, closed], { windowDays: 14, freeFollowUps: 1 }).basis.reason).toBe('case_closed');
  });

  it('the arrival being decided and arrivals after its day are left out', () => {
    const self = arrival('2026-10-29', 'follow_up');
    const later = arrival('2026-10-31', 'new_consultation');
    const anchor = arrival('2026-10-27', 'new_consultation');
    const answer = arrivalCategoryFor({ provider_id: DOCTOR, day: '2026-10-29', windowDays: 14, freeFollowUps: 1, entries: [anchor, self, later], excludeId: self.id });
    expect(answer.category).toBe('follow_up');
    expect(answer.basis.used).toBe(0);
  });
});
