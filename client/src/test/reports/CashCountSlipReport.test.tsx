import { describe, expect, it, vi } from 'vitest';

vi.mock('@react-pdf/renderer', () => {
  const passthrough = (name: string) => {
    const Component = (props: Record<string, unknown>) => props;
    Component.displayName = name;
    return Component;
  };
  return {
    Document: passthrough('Document'),
    Page: passthrough('Page'),
    View: passthrough('View'),
    Text: passthrough('Text'),
    Image: passthrough('Image'),
    StyleSheet: { create: (sheet: Record<string, unknown>) => sheet },
    Font: { register: vi.fn(), registerHyphenationCallback: vi.fn() },
    pdf: vi.fn(),
  };
});

import { CashCountSlipReport, cashCountSlipLines } from '../../reports/CollectionsSlipReport';
import { switchLanguage, t } from '../setup';
import type { CashCount } from '../../api/cash-counts';

const count = (over: Partial<CashCount> = {}): CashCount => ({
  id: 'c1',
  branch: { id: 'br1', name: 'Main', name_ar: 'الرئيسي' },
  cashier: { id: 'u5', name: 'Rana Desk', name_ar: 'رنا' },
  counted_by: { id: 'u1', name: 'Admin User', name_ar: 'المدير' },
  counted_at: '2026-11-02T10:00:00.000Z',
  period_from: '2026-11-01T06:00:00.000Z',
  is_baseline: false,
  state: 'open',
  opening_amount: '20.00',
  cash_received: '100.00',
  cash_refunded: '20.00',
  expected_amount: '100.00',
  counted_amount: '95.00',
  handed_over_amount: '20.00',
  float_amount: '75.00',
  difference: '-5.00',
  note: 'Short at close',
  resolution: null,
  voided: null,
  created_at: '2026-11-02T10:00:00.000Z',
  ...over,
});

const baseline = (): CashCount =>
  count({
    is_baseline: true, state: 'baseline', expected_amount: null, difference: null, opening_amount: null, cash_received: null, cash_refunded: null, period_from: null,
    counted_amount: '50.00', handed_over_amount: '10.00', float_amount: '40.00', note: null,
  });

const tt = (key: string) => t(key);
const base = { currency: 'SAR', printedAt: '2026-11-02T18:02:00', t: tt };

/** v1.63.13 (MVP §12 rule 47, *Hand-over slip*): the slip printed from a count. */
describe('cash count hand-over slip', () => {
  it('prints Expected, Counted, Difference (a shortage with its amount), Handed over and Float left, and the note', async () => {
    await switchLanguage('en');
    const lines = cashCountSlipLines({ count: count(), language: 'en', ...base });
    expect(lines.figures.map((l) => l.label)).toEqual(['Expected cash', 'Counted cash', 'Difference', 'Handed over', 'Float left in the drawer', 'Note']);
    expect(lines.figures[0].value).toMatch(/100\.00/);
    expect(lines.figures[1].value).toMatch(/95\.00/);
    expect(lines.figures[2].value).toMatch(/^Shortage .*5\.00/);
    expect(lines.figures[2].value).not.toMatch(/-/);
    expect(lines.figures[3].value).toMatch(/20\.00/);
    expect(lines.figures[4].value).toMatch(/75\.00/);
    expect(lines.figures[5].value).toBe('Short at close');
  });

  it('a surplus and a balanced count read as such', async () => {
    await switchLanguage('en');
    expect(cashCountSlipLines({ count: count({ difference: '12.00', counted_amount: '112.00' }), language: 'en', ...base }).figures[2].value).toMatch(/^Surplus .*12\.00/);
    expect(cashCountSlipLines({ count: count({ difference: '0.00', counted_amount: '100.00', note: null }), language: 'en', ...base }).figures[2].value).toBe('Balanced');
  });

  it('a baseline prints Baseline instead of the expected amount and the difference: Counted, Handed over and Float left only', async () => {
    await switchLanguage('en');
    const lines = cashCountSlipLines({ count: baseline(), language: 'en', ...base });
    expect(lines.figures.map((l) => l.label)).toEqual(['Result', 'Counted cash', 'Handed over', 'Float left in the drawer']);
    expect(lines.figures[0].value).toBe('Baseline');
    expect(lines.figures[3].value).toMatch(/40\.00/);
    expect(lines.figures.some((l) => l.label === 'Expected cash' || l.label === 'Difference')).toBe(false);
  });

  it('names the cashier, branch, who counted and when; the employee number only when known', async () => {
    await switchLanguage('en');
    const lines = cashCountSlipLines({ count: count(), employeeNumber: 'R-07', language: 'en', ...base });
    expect(lines.header.map((l) => [l.label, l.value])).toEqual(expect.arrayContaining([
      ['Collected by', 'Rana Desk'], ['Employee number', 'R-07'], ['Branch', 'Main'], ['Counted by', 'Admin User'], ['Printed at', '2 November 2026 18:02'],
    ]));
    expect(cashCountSlipLines({ count: count(), language: 'en', ...base }).header.some((l) => l.label === 'Employee number')).toBe(false);
  });

  it('has the two signature blocks, handed over by (the cashier) and received by (blank)', async () => {
    await switchLanguage('en');
    const lines = cashCountSlipLines({ count: count(), language: 'en', ...base });
    expect(lines.handedOverBy.map((l) => l.label)).toEqual(['Name', 'Signature', 'Time']);
    expect(lines.handedOverBy[0].value).toBe('Rana Desk');
    expect(lines.receivedBy[0]).toEqual({ label: 'Name', value: '', rule: true });
    const doc = JSON.stringify(CashCountSlipReport({ count: count(), organization: null, rtl: false, language: 'en', ...base }));
    expect(doc).toContain('Cash hand-over slip');
    expect(doc).toContain('Handed over by');
    expect(doc).toContain('Received by');
    // the blank is a rule across the value column, not a run of underscores (print standard, key-value blocks):
    // the time field keeps its own four-underscore halves, so only a longer run would be a blank drawn as text
    expect(doc).not.toMatch(/_{6,}/);
    const baselineDoc = JSON.stringify(CashCountSlipReport({ count: baseline(), organization: null, rtl: false, language: 'en', ...base }));
    expect(baselineDoc).toContain('Baseline');
    expect(baselineDoc).not.toContain('Expected cash');
  });

  it('prints in Arabic: Arabic names, the shortage and baseline wording, right to left', async () => {
    await switchLanguage('ar');
    const lines = cashCountSlipLines({ count: count(), language: 'ar', ...base });
    expect(lines.header[0]).toEqual({ label: 'المحصِّل', value: 'رنا' });
    expect(lines.figures[2].value).toContain('عجز');
    expect(cashCountSlipLines({ count: baseline(), language: 'ar', ...base }).figures[0].value).toBe('جرد أول (خط أساس)');
    const doc = JSON.stringify(CashCountSlipReport({ count: count(), organization: null, rtl: true, language: 'ar', ...base }));
    expect(doc).toContain('سلّمه');
    expect(doc).toContain('استلمه');
    await switchLanguage('en');
  });
});
