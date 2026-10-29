import { describe, it, expect } from 'vitest';
import { formatMoney } from '../../utils/money';

describe('formatMoney', () => {
  it('formats two decimals with the currency in English', () => {
    const out = formatMoney('1250.5', 'SAR', 'en');
    expect(out).toContain('1,250.50');
    expect(out).toMatch(/SAR/);
  });

  it('uses Arabic-Indic digits in Arabic', () => {
    const out = formatMoney(1250.5, 'SAR', 'ar');
    expect(out).toContain('١');
    expect(out).toContain('٥٠');
    expect(out).not.toMatch(/[0-9]/);
  });

  it('accepts numbers and decimal strings alike, and treats junk as zero', () => {
    expect(formatMoney(10, 'AED', 'en')).toBe(formatMoney('10.00', 'AED', 'en'));
    expect(formatMoney('abc', 'SAR', 'en')).toContain('0.00');
  });

  it('falls back to SAR without a currency', () => {
    expect(formatMoney(1, '', 'en')).toMatch(/SAR/);
  });

  // 045 (MVP v1.43 §12 rule 36, audit FIN-04): a three-decimal currency shows its fils.
  it('shows three decimals for KWD, BHD, OMR and JOD, in English and Arabic', () => {
    expect(formatMoney('12.345', 'KWD', 'en')).toContain('12.345');
    expect(formatMoney(1250.5, 'BHD', 'en')).toContain('1,250.500');
    expect(formatMoney(0, 'OMR', 'en')).toContain('0.000');
    expect(formatMoney('12.345', 'JOD', 'ar')).toContain('٣٤٥');
    expect(formatMoney('12.5', 'SAR', 'en')).toContain('12.50');
    expect(formatMoney('12.5', 'SAR', 'en')).not.toContain('12.500');
  });
});
