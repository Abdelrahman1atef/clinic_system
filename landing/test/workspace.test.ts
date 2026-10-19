import { describe, expect, it } from 'vitest';
import { notYetLines, workflowCount, workspaceCards, type CoverageLine } from '../src/islands/workspace/workspace';

/** 033 (T009; MVP v1.28 G28): cards and counts come only from included coverage — keyed lines first, in a fixed order. */
const coverage: CoverageLine[] = [
  { text: 'Lab orders', text_ar: 'طلبات المختبر', included: false },
  { key: 'billing', text: 'Invoices', text_ar: 'الفواتير', included: true },
  { text: 'Plain line', text_ar: 'سطر عادي', included: true },
  { key: 'appointments', text: 'Appointments', text_ar: 'المواعيد', included: true },
  { key: 'perio', text: 'Perio', text_ar: 'اللثة', included: false },
];

describe('workspace', () => {
  it('builds cards from included lines only, keyed ones first in the fixed order, each with its tour step', () => {
    expect(workspaceCards(coverage, 'en')).toEqual([
      { id: 'appointments', text: 'Appointments', key: 'appointments', step: 'today' },
      { id: 'billing', text: 'Invoices', key: 'billing', step: 'invoice' },
      { id: 'line-2', text: 'Plain line', key: null, step: null },
    ]);
    expect(workspaceCards(coverage, 'ar').map((c) => c.text)).toEqual(['المواعيد', 'الفواتير', 'سطر عادي']);
  });

  it('treats an unknown key as a plain line', () => {
    expect(workspaceCards([{ key: 'teleport' as never, text: 'X', text_ar: 'س', included: true }], 'en')).toEqual([{ id: 'line-0', text: 'X', key: null, step: null }]);
  });

  it('counts workflows only for available or partial specialties with included lines', () => {
    expect(workflowCount({ status: 'available', coverage })).toBe(3);
    expect(workflowCount({ status: 'partial', coverage })).toBe(3);
    expect(workflowCount({ status: 'requested', coverage })).toBeNull();
    expect(workflowCount({ status: 'available', coverage: [] })).toBeNull();
  });

  it('lists what is not included yet, in the page language', () => {
    expect(notYetLines(coverage, 'en')).toEqual(['Lab orders', 'Perio']);
    expect(notYetLines(coverage, 'ar')).toEqual(['طلبات المختبر', 'اللثة']);
  });
});
