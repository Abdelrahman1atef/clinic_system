import { describe, it, expect } from 'vitest';
import { formatTime } from '../../utils/time';

describe('formatTime', () => {
  it('formats 12-hour edge cases', () => {
    expect(formatTime('00:00', '12h')).toBe('12:00 AM');
    expect(formatTime('00:30', '12h')).toBe('12:30 AM');
    expect(formatTime('09:05', '12h')).toBe('9:05 AM');
    expect(formatTime('11:59', '12h')).toBe('11:59 AM');
    expect(formatTime('12:00', '12h')).toBe('12:00 PM');
    expect(formatTime('13:05', '12h')).toBe('1:05 PM');
    expect(formatTime('15:30', '12h')).toBe('3:30 PM');
    expect(formatTime('23:59', '12h')).toBe('11:59 PM');
  });

  it('passes 24-hour through, zero-padded', () => {
    expect(formatTime('15:30', '24h')).toBe('15:30');
    expect(formatTime('09:00', '24h')).toBe('09:00');
    expect(formatTime('9:00', '24h')).toBe('09:00');
    expect(formatTime('15:30:00', '24h')).toBe('15:30');
  });

  it('uses the given AM/PM labels (Arabic)', () => {
    expect(formatTime('08:15', '12h', { am: 'ص', pm: 'م' })).toBe('8:15 ص');
    expect(formatTime('20:15', '12h', { am: 'ص', pm: 'م' })).toBe('8:15 م');
  });

  it('leaves empty and non-time values alone', () => {
    expect(formatTime('', '12h')).toBe('');
    expect(formatTime(null, '12h')).toBe('');
    expect(formatTime('soon', '12h')).toBe('soon');
    expect(formatTime('25:00', '12h')).toBe('25:00');
  });
});
