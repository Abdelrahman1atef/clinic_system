import { describe, it, expect } from 'vitest';
import { APPOINTMENT_STATUSES, canTransition } from '../../api/appointments';

describe('appointment transitions (MVP v1.5 §8, 013 B007-2)', () => {
  it('lets an unconfirmed arrival be checked in directly', () => {
    expect(canTransition('scheduled', 'checked_in')).toBe(true);
    expect(canTransition('confirmed', 'checked_in')).toBe(true);
  });

  it('refuses check-in from every other state', () => {
    for (const from of APPOINTMENT_STATUSES.filter((s) => s !== 'scheduled' && s !== 'confirmed')) {
      expect(canTransition(from, 'checked_in')).toBe(false);
    }
  });

  it('keeps the terminal and re-book rules', () => {
    expect(APPOINTMENT_STATUSES.some((to) => canTransition('completed', to))).toBe(false);
    expect(canTransition('cancelled', 'scheduled')).toBe(true);
    expect(canTransition('no_show', 'scheduled')).toBe(true);
    expect(canTransition('in_progress', 'completed')).toBe(true);
  });
});
