import { describe, it, expect } from 'vitest';
import type { TodayCard } from '../../../api/appointments';
import { TODAY_GROUPS, groupOf, patientCardOf, timerOf } from '../../../components/appointments/todayGroups';

const card = (id: string, status: TodayCard['appointment']['status'], extra: Partial<TodayCard['appointment']> = {}): TodayCard => ({
  appointment: { id, appointment_number: `APT-${id}`, status, start_time: '09:00', end_time: '09:30', type: 'new', check_in_time: null, ...extra },
  patient: { id: 'p1', name: 'Sara Ali', name_ar: null, patient_number: 'P-1', alert_flags: { allergies: false, chronic: false, medications: false, no_show: false } },
  provider: { id: 'u2', name: 'Dina Doctor', name_ar: null },
  room: null,
  encounter: null,
  has_intake: false,
});

/** 039 (MVP v1.35 §8 rules 18 and 22): the Today board's groups with *At the desk — awaiting payment*. */
describe('todayGroups — 039', () => {
  it('puts At the desk — awaiting payment between Not arrived and Waiting', () => {
    expect(TODAY_GROUPS).toEqual(['not_arrived', 'awaiting_payment', 'waiting', 'in_chair', 'done', 'closed']);
    expect(groupOf('awaiting_payment')).toBe('awaiting_payment');
    expect(groupOf('checked_in')).toBe('waiting');
    expect(groupOf('scheduled')).toBe('not_arrived');
  });

  it('times the desk from the arrival, and warns after the waiting threshold', () => {
    const now = Date.parse('2026-10-23T10:00:00.000Z');
    expect(timerOf(card('a1', 'awaiting_payment', { check_in_time: '2026-10-23T09:55:00.000Z' }), now)).toEqual({ kind: 'awaiting_payment', minutes: 5, warning: false });
    expect(timerOf(card('a1', 'awaiting_payment', { check_in_time: '2026-10-23T09:30:00.000Z' }), now)).toMatchObject({ minutes: 30, warning: true });
    expect(timerOf(card('a1', 'awaiting_payment'), now)).toBeNull();
  });

  it('counts a patient paying at the desk as present: after the chair, with the waiting room, before what is still to come', () => {
    const cards = [card('later', 'scheduled', { start_time: '08:00' }), card('desk', 'awaiting_payment', { start_time: '11:00' })];
    expect(patientCardOf(cards, 'p1')?.appointment.id).toBe('desk');
    expect(patientCardOf([...cards, card('chair', 'in_progress', { start_time: '12:00' })], 'p1')?.appointment.id).toBe('chair');
  });
});
