import { describe, it, expect } from 'vitest';
import { visibleSections } from '../../layout/navigation';

/**
 * 050 (MVP v1.48 §20, §12 rule 37; owner decisions 2026-10-28, D1/D4): the *Billing* section per system role. The Receptionist
 * sees two entries — *Invoices* and *My collections* — and never the doctors' income, the receivables, the payment list or the
 * cash summary; Owner, Admin and Accountant keep their five; a doctor keeps Invoices, Receivables and Provider income (their own).
 */
type Scope = 'all' | 'own' | 'summary' | 'financial';

/** `canAny` / `canFullyAny` as `usePermissions` builds them from a login payload's grants and scopes. */
const grantsOf = (scopes: Record<string, Scope>) => {
  const canAny = (pairs: string[]) => pairs.some((p) => p in scopes);
  const canFullyAny = (pairs: string[]) => pairs.some((p) => scopes[p] === 'all');
  return { canAny, canFullyAny };
};

const billingOf = (scopes: Record<string, Scope>): string[] => {
  const { canAny, canFullyAny } = grantsOf(scopes);
  return visibleSections(canAny, canFullyAny).find((s) => s.labelKey === 'nav.billing')?.items.map((i) => i.to)
    .filter((to) => !to.startsWith('/billing/accounting')) ?? [];
};
const accountingLinksOf = (scopes: Record<string, Scope>): string[] => {
  const { canAny, canFullyAny } = grantsOf(scopes);
  return visibleSections(canAny, canFullyAny).find((s) => s.labelKey === 'nav.billing')?.items
    .map((item) => item.to).filter((to) => to.startsWith('/billing/accounting')) ?? [];
};

// The §20 cells of the billing rows (config/permissions.ts) for each system role.
const RECEPTIONIST: Record<string, Scope> = { 'invoices:read': 'all', 'invoices:create': 'all', 'payments:read': 'own', 'payments:create': 'all' };
const ACCOUNTANT: Record<string, Scope> = {
  'invoices:read': 'all', 'invoices:create': 'all', 'invoices:update': 'all', 'payments:read': 'all', 'payments:create': 'all', 'payments:refund': 'all', 'income:read': 'all',
};
const DOCTOR: Record<string, Scope> = { 'invoices:read': 'summary', 'income:read': 'own' };
const ADMIN: Record<string, Scope> = { ...ACCOUNTANT, 'services:write': 'all' };

describe('navigation — 050 reception money', () => {
  it('the Receptionist: Invoices and My collections only', () => {
    expect(billingOf(RECEPTIONIST)).toEqual(['/billing/invoices', '/billing/collections']);
  });

  it('the Accountant, the Admin and the Owner keep their five (no My collections — they open anyone\'s from the cash summary)', () => {
    // v1.63.8 (§12 rule 44): + Return requests for whoever holds Invoices Update.
    const five = ['/billing/invoices', '/billing/payments', '/billing/receivables', '/billing/cash-summary', '/billing/income', '/billing/returns'];
    expect(billingOf(ACCOUNTANT)).toEqual(five);
    expect(billingOf(ADMIN)).toEqual(five);
  });

  it('a doctor: Invoices, Receivables and Provider income (their own)', () => {
    expect(billingOf(DOCTOR)).toEqual(['/billing/invoices', '/billing/receivables', '/billing/income']);
  });

  it('Invoices Read alone never shows an income view; Payments Read (a) never shows everyone\'s payments', () => {
    expect(billingOf({ 'invoices:read': 'all' })).toEqual(['/billing/invoices']);
    expect(billingOf({ 'payments:read': 'own' })).toEqual(['/billing/collections']);
  });

  it('the Assistant has no billing section at all', () => {
    const { canAny, canFullyAny } = grantsOf({ 'patients:read': 'all' });
    expect(visibleSections(canAny, canFullyAny).some((s) => s.labelKey === 'nav.billing')).toBe(false);
  });

  it('shows accounting workspaces only under their read/setup/payroll grants', () => {
    // #136 added a fifth workspace under the same grant: the cost allocations the monthly close counts, so the Owner can see what is holding
    // the month instead of only reading the number on the close checklist. It sits after the reports, where the other repair-and-review
    // screens are, and it is granted by `accounting:read` like the three beside it.
    expect(accountingLinksOf({ 'accounting:read': 'financial' })).toEqual([
      '/billing/accounting/review', '/billing/accounting/allocations', '/billing/accounting/operations', '/billing/accounting/reports',
      '/billing/accounting/cost-allocations',
    ]);
    expect(accountingLinksOf({ 'accounting:setup': 'all' })).toEqual(['/billing/accounting']);
    expect(accountingLinksOf({ 'accounting_payroll:read': 'financial' })).toEqual(['/billing/accounting/payroll']);
  });
});
