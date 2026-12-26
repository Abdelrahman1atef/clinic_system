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

import { CollectionsSlipReport, collectionsSlipLines } from '../../reports/CollectionsSlipReport';
import { switchLanguage, t } from '../setup';
import type { Collections, CollectionRow } from '../../api/billing';

const row = (over: Partial<CollectionRow> = {}): CollectionRow => ({
  id: 'pay1', payment_number: 'PAY-00001', kind: 'payment', amount: '30.00', payment_method: 'cash', reference_number: null, refund_reason: null,
  recorded_at: '2026-10-28T06:15:00.000Z', recorded_time: '09:15', recorded_date: '2026-10-28', payment_date: '2026-10-28', back_dated: false,
  invoice: { id: 'i1', invoice_number: 'INV-2026-00001' }, patient: { id: 'p1', name: 'Sara Ali', name_ar: 'سارة علي', patient_number: 'P-1' }, refund_of: null,
  ...over,
});

const collections = (over: Partial<Collections> = {}): Collections => ({
  date: '2026-10-28',
  from: '2026-10-28',
  to: '2026-10-28',
  by_day: [{ date: '2026-10-28', received: '40.00', refunded: '5.00', net: '35.00', cash_to_hand_over: '35.00', count: 3 }],
  branch: { id: 'br1', name: 'Main', name_ar: 'الرئيسي' },
  cashier: { id: 'u5', name: 'Rana Desk', name_ar: 'رنا', employee_number: 'R-07' },
  currency: 'SAR',
  by_method: [{ method: 'cash', received: '40.00', refunded: '5.00', net: '35.00', count: 3 }],
  cash_to_hand_over: '35.00',
  total_received: '40.00',
  total_refunded: '5.00',
  net: '35.00',
  payment_count: 2,
  refund_count: 1,
  invoice_count: 2,
  payments: [row(), row({ id: 'pay2', payment_number: 'PAY-00002', amount: '10.00', recorded_time: '14:05', payment_date: '2026-10-20', back_dated: true })],
  refunds: [row({ id: 'ref1', payment_number: 'PAY-00003', kind: 'refund', amount: '5.00', recorded_time: '15:00', refund_of: { id: 'pay1', payment_number: 'PAY-00001' } })],
  generated_at: '2026-10-28T12:00:00.000Z',
  ...over,
});

const tt = (key: string) => t(key);

/** 050 (MVP v1.48 §12 rule 37, FR-013): the hand-over slip — who, where, when, the totals, every row and two signature blocks. */
describe('collections hand-over slip', () => {
  // Clinic feedback 2026-10-30 (MVP v1.53 §12 rule 37): a period prints its two ends, a line per day and each row's day.
  it('prints a period: Period from–to, a line per day and the rows with their day; one day keeps Day and no day table', async () => {
    await switchLanguage('en');
    const period = collectionsSlipLines({
      collections: collections({ from: '2026-10-26', to: '2026-10-28', payments: [row({ recorded_date: '2026-10-26' })], refunds: [] }),
      language: 'en', printedAt: 'x', t: tt,
    });
    expect(period.header).toContainEqual({ label: 'Period', value: '26 October 2026 – 28 October 2026' });
    expect(period.dayRows.map((r) => [r[0], r[5]])).toEqual([['28 October 2026', '3']]);
    expect(period.dayRows[0][4]).toMatch(/35\.00/);
    expect(period.rows[0][0]).toBe('26 October 2026 09:15');
    const oneDay = collectionsSlipLines({ collections: collections(), language: 'en', printedAt: 'x', t: tt });
    expect(oneDay.header).toContainEqual({ label: 'Day', value: '28 October 2026' });
    expect(oneDay.dayRows).toEqual([]);
  });

  it('names the cashier, employee number, branch, day and print time, with the cash to hand over', async () => {
    await switchLanguage('en');
    const lines = collectionsSlipLines({ collections: collections(), language: 'en', printedAt: '2026-10-28T18:02:00', t: tt });
    expect(lines.header).toEqual([
      { label: 'Collected by', value: 'Rana Desk' },
      { label: 'Employee number', value: 'R-07' },
      { label: 'Branch', value: 'Main' },
      { label: 'Day', value: '28 October 2026' },
      { label: 'Printed at', value: '28 October 2026 18:02' },
    ]);
    expect(lines.totals.find((l) => l.label === 'Cash to hand over')?.value).toMatch(/35\.00/);
    expect(lines.totals.find((l) => l.label === 'Invoices collected on')?.value).toBe('2');
    expect(lines.methodRows).toHaveLength(1);
    expect(lines.methodRows[0][0]).toBe('Cash');
    expect(lines.methodRows[0][4]).toBe('3');
  });

  it('lists every payment and refund with its recorded time; a refund carries a minus', async () => {
    await switchLanguage('en');
    const lines = collectionsSlipLines({ collections: collections(), language: 'en', printedAt: 'x', formatTime: (hhmm) => `[${hhmm}]`, t: tt });
    expect(lines.rows.map((r) => r[1])).toEqual(['PAY-00001', 'PAY-00002', 'PAY-00003']);
    expect(lines.rows[0][0]).toBe('[09:15]');
    expect(lines.rows[2][5].startsWith('-')).toBe(true);
    expect(lines.rows[0][3]).toBe('Sara Ali');
  });

  it('has the two signature blocks — handed over by (the cashier) and received by (blank) — each with name, signature and time', async () => {
    await switchLanguage('en');
    const lines = collectionsSlipLines({ collections: collections(), language: 'en', printedAt: 'x', t: tt });
    expect(lines.handedOverBy.map((l) => l.label)).toEqual(['Name', 'Signature', 'Time']);
    expect(lines.handedOverBy[0].value).toBe('Rana Desk');
    expect(lines.receivedBy.map((l) => l.label)).toEqual(['Name', 'Signature', 'Time']);
    expect(lines.receivedBy[0]).toEqual({ label: 'Name', value: '', rule: true });
    const doc = JSON.stringify(CollectionsSlipReport({ collections: collections(), organization: null, rtl: false, language: 'en', printedAt: 'x', t: tt }));
    expect(doc).toContain('Cash hand-over slip');
    expect(doc).toContain('Handed over by');
    expect(doc).toContain('Received by');
    // the blank is a rule across the value column, not a run of underscores (print standard, key-value blocks):
    // the time field keeps its own four-underscore halves, so only a longer run would be a blank drawn as text
    expect(doc).not.toMatch(/_{6,}/);
  });

  it('prints in Arabic: Arabic names and labels, right to left', async () => {
    await switchLanguage('ar');
    const lines = collectionsSlipLines({ collections: collections(), language: 'ar', printedAt: 'x', t: tt });
    expect(lines.header[0]).toEqual({ label: 'المحصِّل', value: 'رنا' });
    expect(lines.header[2].value).toBe('الرئيسي');
    expect(lines.handedOverBy[0].value).toBe('رنا');
    expect(lines.rows[0][3]).toBe('سارة علي');
    const doc = JSON.stringify(CollectionsSlipReport({ collections: collections(), organization: null, rtl: true, language: 'ar', printedAt: 'x', t: tt }));
    expect(doc).toContain('إيصال تسليم العهدة');
    expect(doc).toContain('سلّمه');
    expect(doc).toContain('استلمه');
    await switchLanguage('en');
  });

  it('a day with nothing recorded still prints (a nil hand-over) with the empty note', async () => {
    await switchLanguage('en');
    const empty = collections({ by_method: [], payments: [], refunds: [], cash_to_hand_over: '0.00', total_received: '0.00', total_refunded: '0.00', net: '0.00', invoice_count: 0 });
    const lines = collectionsSlipLines({ collections: empty, language: 'en', printedAt: 'x', t: tt });
    expect(lines.rows).toEqual([]);
    expect(JSON.stringify(CollectionsSlipReport({ collections: empty, organization: null, rtl: false, language: 'en', printedAt: 'x', t: tt }))).toContain('Nothing recorded on this day');
  });
});
