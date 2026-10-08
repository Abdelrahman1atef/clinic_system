import { describe, it, expect } from 'vitest';
import { REPORT_TABS, isReportTab, isTabAllowed, reportScopeOf, tabsFor } from '../../../components/reports/reportTabs';

/** 025 research R12 (FR-027, MVP v1.20 §15 rule 3): the tabs each Reports Read scope may open, in the Owner order. */
describe('report tabs', () => {
  it('lists the tabs in the §1 Owner order', () => {
    expect(REPORT_TABS).toEqual(['revenue', 'patients', 'appointments', 'outstanding']);
  });

  it('gives Owner and Admin every tab, the doctor their practice, the accountant the money', () => {
    expect(tabsFor('all')).toEqual(['revenue', 'patients', 'appointments', 'outstanding']);
    expect(tabsFor('summary')).toEqual(['revenue', 'patients', 'appointments']);
    expect(tabsFor('financial')).toEqual(['revenue', 'outstanding']);
  });

  it('gives nothing without Reports Read, and reads any other qualifier as the narrowest', () => {
    expect(tabsFor(null)).toEqual([]);
    expect(tabsFor(undefined)).toEqual([]);
    expect(tabsFor('own')).toEqual(tabsFor('summary'));
    expect(reportScopeOf('own')).toBe('summary');
    expect(reportScopeOf('financial')).toBe('financial');
    expect(reportScopeOf(null)).toBeNull();
  });

  it('allows a tab only when the scope offers it', () => {
    expect(isTabAllowed('outstanding', 'all')).toBe(true);
    expect(isTabAllowed('outstanding', 'summary')).toBe(false);
    expect(isTabAllowed('appointments', 'financial')).toBe(false);
    expect(isTabAllowed('patients', 'financial')).toBe(false);
    expect(isTabAllowed('revenue', 'financial')).toBe(true);
    expect(isTabAllowed('nonsense', 'all')).toBe(false);
    expect(isTabAllowed(undefined, 'all')).toBe(false);
    expect(isReportTab('revenue')).toBe(true);
    expect(isReportTab('dashboard')).toBe(false);
  });
});
