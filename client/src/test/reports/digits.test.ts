import { describe, expect, it } from 'vitest';
import { localDigits } from '../../reports/digits';

/** 062 FR-003: Arabic documents print numbers Arabic-Indic; identifiers keep Western digits. */
describe('localDigits', () => {
  it('leaves English text and text without digits alone', () => {
    expect(localDigits('Room 2 · INV-2026-00042', false)).toBe('Room 2 · INV-2026-00042');
    expect(localDigits('بدون أرقام', true)).toBe('بدون أرقام');
  });

  it('turns quantities, rooms, percentages and times into Arabic-Indic digits, with the Arabic decimal mark', () => {
    expect(localDigits('2', true)).toBe('٢');
    expect(localDigits('غرفة 12', true)).toBe('غرفة ١٢');
    expect(localDigits('10:15', true)).toBe('١٠:١٥');
    expect(localDigits('15.00 %', true)).toBe('١٥٫٠٠ %');
  });

  it('keeps identifiers: a token with a Latin letter, and a run of nine or more digits (tax number, phone, national ID)', () => {
    expect(localDigits('INV-2026-00042 P-00001 LIC-77 AUTH-4821', true)).toBe('INV-2026-00042 P-00001 LIC-77 AUTH-4821');
    expect(localDigits('300012345600003', true)).toBe('300012345600003');
    expect(localDigits('‎300012345600003‎', true)).toBe('‎300012345600003‎');
    expect(localDigits('0551234567', true)).toBe('0551234567');
  });
});
