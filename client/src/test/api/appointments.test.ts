import { describe, it, expect } from 'vitest';
import { APPOINTMENT_STATUSES, canTransition, offersCheckIn } from '../../api/appointments';

describe('appointment transitions (MVP v1.5 §8, 013 B007-2)', () => {
  it('lets an unconfirmed arrival be checked in directly', () => {
    expect(canTransition('scheduled', 'checked_in')).toBe(true);
    expect(canTransition('confirmed', 'checked_in')).toBe(true);
  });

  it('refuses check-in from every other state but the desk (039: the payment admits from Awaiting payment)', () => {
    for (const from of APPOINTMENT_STATUSES.filter((s) => s !== 'scheduled' && s !== 'confirmed' && s !== 'awaiting_payment')) {
      expect(canTransition(from, 'checked_in')).toBe(false);
    }
  });

  it('keeps the terminal and re-book rules', () => {
    expect(APPOINTMENT_STATUSES.some((to) => canTransition('completed', to))).toBe(false);
    expect(canTransition('cancelled', 'scheduled')).toBe(true);
    expect(canTransition('no_show', 'scheduled')).toBe(true);
    expect(canTransition('in_progress', 'completed')).toBe(true);
  });

  // 039 (MVP v1.35 §8 rule 22): Awaiting payment between the arrival and the waiting room.
  it('mirrors Awaiting payment: from Scheduled and Confirmed, on to Checked-in, Cancelled or No-show', () => {
    expect(APPOINTMENT_STATUSES.indexOf('awaiting_payment')).toBe(APPOINTMENT_STATUSES.indexOf('checked_in') - 1);
    expect(canTransition('scheduled', 'awaiting_payment')).toBe(true);
    expect(canTransition('confirmed', 'awaiting_payment')).toBe(true);
    expect(canTransition('checked_in', 'awaiting_payment')).toBe(false);
    expect(canTransition('awaiting_payment', 'checked_in')).toBe(true);
    expect(canTransition('awaiting_payment', 'cancelled')).toBe(true);
    expect(canTransition('awaiting_payment', 'no_show')).toBe(true);
    expect(canTransition('awaiting_payment', 'in_progress')).toBe(false);
  });

  it('offers Check in on an arrival only — never to a patient paying at the desk', () => {
    expect(offersCheckIn('scheduled')).toBe(true);
    expect(offersCheckIn('confirmed')).toBe(true);
    expect(offersCheckIn('awaiting_payment')).toBe(false);
    expect(offersCheckIn('checked_in')).toBe(false);
  });
});
